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
    # emoji as a memory aid, "5. Mose", verses joined with "+"
    ("Basic", "Front", {"Front": "5. Mose 31,6 💪", "Back": "Seid stark und mutig! Fürchtet euch nicht und lasst euch nicht vor ihnen erschrecken!"}, True),
    ("Basic", "Front", {"Front": "Philipper 2,3+4", "Back": "3 Tut nichts aus Selbstsucht oder nichtigem Ehrgeiz, sondern in Demut achte einer den anderen höher als sich selbst.<br>"
                                                         "4 Jeder sehe nicht auf das Seine, sondern jeder auch auf das des anderen."}, True),
    # the same verse as the old add-on notes below: merged, not converted a second time
    ("Basic", "Back", {"Front": "Er zweifelte nicht an der Verheißung Gottes durch Unglauben, sondern wurde gestärkt im Glauben.",
                        "Back": "Römer 4,20"}, True),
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


# An older version of the Bible Memorizer add-on: "last_letters" is the last field and the
# templates are named the other way round (ord 0 "Card 4" masks word endings, ord 3 "Card 1"
# shows only the context). BibleZ must keep this shape on export, or Anki copies the note type.
OLD_FIELDS = ["answer", "verse_number", "verse_part", "table", "front", "back", "first_letters", "title", "id", "last_letters"]
OLD_TEMPLATES = [
    ("Card 4", '{{#last_letters}}<div>{{title}}</div><div class="front">{{front}} {{last_letters}}</div>{{/last_letters}}'),
    ("Card 2", '<div>{{title}}</div><div class="front">{{front}} {{first_letters}}</div>'),
    ("Card 3", '{{#table}}<div>{{title}}</div><div class="table">{{table}}</div>{{/table}}'),
    ("Card 1", '<div>{{title}}</div><div class="front">{{front}}</div>'),
]


def add_old_bible_memorizer(col: Collection, deck: int) -> list:
    mm = col.models
    nt = mm.new("Bible Memorizer")
    for name in OLD_FIELDS:
        mm.add_field(nt, mm.new_field(name))
    for name, qfmt in OLD_TEMPLATES:
        t = mm.new_template(name)
        t["qfmt"] = qfmt
        t["afmt"] = "{{FrontSide}}<hr id=answer>{{#back}}{{back}}{{/back}}{{^back}}{{answer}}{{/back}}" if name == "Card 1" else "{{FrontSide}}<hr id=answer>{{answer}}"
        mm.add_template(nt, t)
    nt["sortf"] = OLD_FIELDS.index("id")
    mm.add(nt)
    chunks = ["Er zweifelte nicht an der Verheißung Gottes durch Unglauben,", "sondern wurde gestärkt im Glauben."]
    notes = []
    for i, text in enumerate(chunks):
        note = col.new_note(nt)
        note["answer"], note["verse_number"], note["verse_part"] = text, "1", "ab"[i]  # pasted without a verse number
        note["front"] = "[Beginning]" if i == 0 else chunks[0]
        note["back"] = "<br>".join(chunks[i:]) + "<br>"
        note["first_letters"] = " ".join(w[0] for w in text.split())
        note["last_letters"] = " ".join(w[:-1] + "_" for w in text.split())
        note["title"], note["id"] = "Römer 4,20 🙂", f"1690000000000-{i}"
        col.add_note(note, deck)
        notes.append(note)
    return notes


LPCG_FIELDS = ["Line", "Context", "Title", "Author", "Sequence", "Prompt"]
PSALM_1 = ["1 Glücklich zu preisen ist, wer nicht dem Rat gottloser Menschen folgt,", "wer nicht denselben Weg geht wie jene, die Gott ablehnen,",
           "2 Glücklich zu preisen ist, wer Verlangen hat nach dem Gesetz des HERRN", "und darüber nachdenkt Tag und Nacht. □"]


def add_lpcg(col: Collection, deck: int) -> list:
    """Notes like the "Lyrics/Poetry Cloze Generator" add-on writes them: one per line, two lines to recite."""
    mm = col.models
    nt = mm.new("LPCG 1.0")
    for name in LPCG_FIELDS:
        mm.add_field(nt, mm.new_field(name))
    t = mm.new_template("LPCG1")
    t["qfmt"] = '<div class="title">{{Title}} {{Sequence}}</div><div class="lines">{{Context}}<div class="prompt">{{Prompt}}</div></div>'
    t["afmt"] = '<div class="title">{{Title}} {{Sequence}}</div><div class="lines">{{Context}}<div class="answer">{{Line}}</div></div>'
    mm.add_template(nt, t)
    mm.add(nt)
    notes = []
    for i in range(len(PSALM_1)):
        note = col.new_note(nt)
        note["Line"] = "".join(f"<p>{l}</p>" for l in PSALM_1[i : i + 2])
        note["Context"] = "".join(f"<p>{l}</p>" for l in (["[Beginning]"] + PSALM_1)[max(0, i - 1) : i + 1])
        note["Title"], note["Sequence"], note["Prompt"] = "Zwei Wege zur Wahl", str(i + 1), "[...2]"
        col.add_note(note, deck)
        notes.append(note)
    # only lines 2 and 4 of a poem: incomplete, not imported
    for seq, line in [(2, "2 Er weidet mich auf grünen Auen"), (4, "3 Er erquickt meine Seele.")]:
        note = col.new_note(nt)
        note["Line"], note["Context"] = f"<p>{line}</p>", "<p>…</p>"
        note["Title"], note["Sequence"], note["Prompt"] = "Psalm 23 (Lücke)", str(seq), "[...1]"
        col.add_note(note, deck)
    return notes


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
        old_notes = add_old_bible_memorizer(col, study)
        lpcg_notes = add_lpcg(col, study)

        col.decks.select(study)
        ratings = [CardAnswer.GOOD, CardAnswer.AGAIN, CardAnswer.GOOD, CardAnswer.EASY, CardAnswer.GOOD]
        answered = 0
        for i in range(80):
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
        def cards_of(note):
            return [{"id": c.id, "ord": c.ord, "template": note.note_type()["tmpls"][c.ord]["name"],
                     "reviews": col.db.scalar("select count() from revlog where cid = ? and ease > 0", c.id)} for c in note.cards()]
        old = [{"id": n.id, "guid": n.guid, "cards": cards_of(col.get_note(n.id))} for n in old_notes]
        lpcg = [{"id": n.id, "guid": n.guid, "cards": cards_of(col.get_note(n.id))} for n in lpcg_notes]
        expected = {"anki": __import__("anki.buildinfo").buildinfo.version, "answered": answered, "notes": expected_notes,
                    "oldAddonNotes": old, "lpcgNotes": lpcg, "oldFields": OLD_FIELDS, "oldTemplates": [n for n, _ in OLD_TEMPLATES]}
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
