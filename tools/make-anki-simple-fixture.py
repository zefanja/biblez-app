#!/usr/bin/env python3
"""Creates a real Anki export with *simple* verse notes (front/back) for the importer tests.

Simple notes hold the reference on one side and the verse on the other
(Anki's "Basic", "Basic (and reversed card)", or a German "Einfach" note type
with the fields "Vorderseite"/"Rückseite"). BibleZ converts them into chunks
(product brief §4.7). The cards are reviewed with FSRS so the history can be
checked, and the collection is exported twice:

  packages/core/test/fixtures/anki-simple-legacy.apkg  (collection.anki21)
  packages/core/test/fixtures/anki-simple-modern.apkg  (collection.anki21b)
  packages/core/test/fixtures/anki-simple-expected.json

Usage: .venv/bin/python tools/make-anki-simple-fixture.py
"""

import json
import tempfile
from pathlib import Path

from anki.collection import Collection, ExportAnkiPackageOptions
from anki.scheduler.v3 import CardAnswer

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "packages" / "core" / "test" / "fixtures"

# (note type, reference field, fields, review it?)
NOTES = [
    # reference → text (Basic)
    ("Basic", "Front", {"Front": "Joh 3,16", "Back": "Denn also hat Gott die Welt geliebt, dass er seinen eingeborenen Sohn gab, "
                         "damit jeder, der an ihn glaubt, nicht verloren geht, sondern ewiges Leben hat."}, True),
    # text → reference (Basic, the other way round), verse number and reference in brackets in the text
    ("Basic", "Back", {"Front": "28 Wir wissen aber, dass denen, die Gott lieben, alle Dinge zum Guten mitwirken. (Röm 8,28)",
                        "Back": "Röm 8,28"}, True),
    # both directions
    ("Basic (and reversed card)", "Front", {"Front": "Ps 23,1", "Back": "Der HERR ist mein Hirte, mir wird nichts mangeln."}, True),
    # German note type, HTML, a note in brackets after the reference, a range with verse numbers
    ("Einfach", "Vorderseite", {"Vorderseite": "Röm 12,1-2 <i>(Elberfelder)</i>",
                                 "Rückseite": "<b>1</b> Ich ermahne euch nun, Brüder, durch die Erbarmungen Gottes, eure Leiber darzustellen als ein lebendiges Opfer.<br>"
                                              "<b>2</b> Und seid nicht gleichförmig dieser Welt, sondern werdet verwandelt durch die Erneuerung des Sinnes."}, True),
    # never reviewed
    ("Basic", "Front", {"Front": "Mt 6,33", "Back": "Trachtet aber zuerst nach dem Reich Gottes und nach seiner Gerechtigkeit."}, False),
    # not a verse: must be ignored
    ("Basic", None, {"Front": "Hauptstadt von Frankreich?", "Back": "Paris"}, True),
]


def add_einfach(col: Collection) -> None:
    mm = col.models
    nt = mm.new("Einfach")
    for name in ["Vorderseite", "Rückseite"]:
        mm.add_field(nt, mm.new_field(name))
    t = mm.new_template("Karte 1")
    t["qfmt"] = "{{Vorderseite}}"
    t["afmt"] = "{{FrontSide}}<hr id=answer>{{Rückseite}}"
    mm.add_template(nt, t)
    mm.add(nt)


def answer(col: Collection, rating) -> bool:
    card = col.sched.getCard()
    if not card:
        return False
    card.start_timer()
    states = col._backend.get_scheduling_states(card.id)
    col.sched.answer_card(col.sched.build_answer(card=card, states=states, rating=rating))
    return True


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        col = Collection(str(Path(tmp) / "c.anki2"))
        col.set_config("fsrs", True)
        add_einfach(col)
        deck = col.decks.id("Verse")
        study = col.decks.id("Verse::Lernen")
        notes = []
        for kind, ref_field, fields, review in NOTES:
            note = col.new_note(col.models.by_name(kind))
            for k, v in fields.items():
                note[k] = v
            col.add_note(note, study if review else deck)
            notes.append((note, kind, ref_field))

        col.decks.select(study)
        ratings = [CardAnswer.GOOD, CardAnswer.AGAIN, CardAnswer.GOOD, CardAnswer.EASY, CardAnswer.GOOD]
        answered = 0
        for i in range(40):
            if not answer(col, ratings[i % len(ratings)]):
                break
            answered += 1

        expected_notes = []
        for note, kind, ref_field in notes:
            note = col.get_note(note.id)
            nt = note.note_type()
            cards = []
            for card in note.cards():
                qfmt = nt["tmpls"][card.ord]["qfmt"]
                revlog = col.db.all("select id, ease, type from revlog where cid = ? order by id", card.id)
                cards.append({"id": card.id, "ord": card.ord, "frontShowsReference": ref_field is not None and "{{" + ref_field + "}}" in qfmt,
                              "revlog": [{"id": r[0], "ease": r[1], "type": r[2]} for r in revlog]})
            expected_notes.append({"id": note.id, "guid": note.guid, "notetype": kind, "referenceField": ref_field,
                                   "fields": dict(note.items()), "cards": cards})
        expected = {"anki": __import__("anki.buildinfo").buildinfo.version, "answered": answered, "notes": expected_notes}
        for legacy, name in [(True, "anki-simple-legacy.apkg"), (False, "anki-simple-modern.apkg")]:
            col.export_anki_package(
                out_path=str(OUT / name),
                options=ExportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True, with_media=False, legacy=legacy),
                limit=None,
            )
        col.close()
    (OUT / "anki-simple-expected.json").write_text(json.dumps(expected, ensure_ascii=False, indent=1))
    print(f"{len(expected_notes)} simple notes, {answered} answers → {OUT}")


if __name__ == "__main__":
    main()
