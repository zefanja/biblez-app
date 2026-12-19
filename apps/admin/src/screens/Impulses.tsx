import { useState, type FormEvent } from "react";
import { api, type Impulse, type ImpulseInput, type ImpulseKind } from "../api";
import { go, useRoute, useSession } from "../App";
import { useLang, useT, type Lang } from "../i18n";
import { Confirm, Dialog, ErrorNote, Field, Icon, useLoad } from "../ui";

const KINDS: ImpulseKind[] = ["word", "tip", "enc"];
const kindKey = { word: "impKindWord", tip: "impKindTip", enc: "impKindEnc" } as const;

/** "2026-12-24" → "24. Dezember 2026" / "24 December 2026" */
function day(lang: Lang, v: string): string {
  return new Date(`${v}T00:00:00Z`).toLocaleDateString(lang === "de" ? "de-DE" : "en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

/** The local date as YYYY-MM-DD (the app compares with the device's day). */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Impulses of the day for the app: the church's own, next to the ones the app ships with (admins). */
export function Impulses() {
  const t = useT();
  const { query } = useRoute();
  const { data, error, reload } = useLoad(() => api.impulses(), []);
  const [deleting, setDeleting] = useState<Impulse | null>(null);
  const { toast } = useSession();
  const editId = query.get("edit");
  const editing = editId ? data?.impulses.find((i) => i.id === editId) : undefined;
  const creating = query.get("new") === "1";
  const list = data?.impulses ?? [];

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>{t("impulsesTitle")}</h1>
          <p className="muted">{t("impulsesIntro")}</p>
        </div>
        <button className="btn primary" onClick={() => go("impulses?new=1")}>
          <Icon name="plus" /> {t("newImpulse")}
        </button>
      </header>
      <ErrorNote error={error} />
      {data && !list.length && <p className="empty muted">{t("noImpulses")}</p>}
      <ul className="impulse-list">
        {list.map((i) => (
          <ImpulseItem key={i.id} impulse={i} onDelete={() => setDeleting(i)} />
        ))}
      </ul>
      {(creating || editing) && (
        <ImpulseDialog
          impulse={editing}
          onClose={() => go("impulses", true)}
          onSaved={() => {
            reload();
            go("impulses", true);
            toast(t("saved"));
          }}
        />
      )}
      {deleting && (
        <Confirm
          text={t("deleteImpulseText")}
          action={t("deleteImpulse")}
          danger
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            await api.deleteImpulse(deleting.id);
            setDeleting(null);
            reload();
          }}
        />
      )}
    </div>
  );
}

function ImpulseItem({ impulse: i, onDelete }: { impulse: Impulse; onDelete: () => void }) {
  const t = useT();
  const lang = useLang();
  const now = today();
  const ended = !!i.endsOn && i.endsOn < now;
  const upcoming = !!i.startsOn && i.startsOn > now;
  const period =
    i.startsOn && i.endsOn
      ? t("impPeriodBoth", { from: day(lang, i.startsOn), to: day(lang, i.endsOn) })
      : i.startsOn
        ? t("impPeriodFrom", { from: day(lang, i.startsOn) })
        : i.endsOn
          ? t("impPeriodTo", { to: day(lang, i.endsOn) })
          : null;
  const texts = [
    { l: "DE", text: i.textDe, ref: i.refDe },
    { l: "EN", text: i.textEn, ref: i.refEn },
  ].filter((x) => x.text);
  return (
    <li className="panel impulse-item" data-testid="impulse">
      <div className="row wrap">
        <span className={`badge kind-${i.kind}`}>{t(kindKey[i.kind])}</span>
        {!i.active && <span className="badge minor">{t("impInactive")}</span>}
        {i.active && ended && <span className="badge minor">{t("impEnded")}</span>}
        {i.active && upcoming && <span className="badge minor">{t("impUpcoming")}</span>}
        {period && <span className="small muted">{period}</span>}
        <span className="grow" />
        <button className="btn ghost small-btn" onClick={() => go(`impulses?edit=${i.id}`)}>
          {t("edit")}
        </button>
        <button className="btn danger small-btn" onClick={onDelete}>
          {t("delete")}
        </button>
      </div>
      {texts.map((x) => (
        <div key={x.l} className="impulse-text">
          <span className="lang-tag" aria-label={x.l === "DE" ? "Deutsch" : "English"}>
            {x.l}
          </span>
          <div>
            <p>{x.text}</p>
            {x.ref && <p className="small muted">{x.ref}</p>}
          </div>
        </div>
      ))}
    </li>
  );
}

function ImpulseDialog({ impulse, onClose, onSaved }: { impulse?: Impulse; onClose: () => void; onSaved: () => void }) {
  const t = useT();
  const [v, setV] = useState<ImpulseInput>(
    impulse ?? { kind: "tip", textDe: "", refDe: "", textEn: "", refEn: "", active: true, startsOn: null, endsOn: null },
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = (patch: Partial<ImpulseInput>) => {
    setV({ ...v, ...patch });
    setError(null);
  };
  const word = v.kind === "word";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (impulse) await api.updateImpulse(impulse.id, v);
      else await api.createImpulse(v);
      onSaved();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };

  return (
    <Dialog title={impulse ? t("editImpulse") : t("newImpulse")} onClose={onClose} wide>
      <form className="form" onSubmit={submit}>
        <fieldset className="field">
          <legend>{t("impKind")}</legend>
          <div className="row wrap">
            {KINDS.map((k) => (
              <label key={k} className="radio">
                <input type="radio" name="kind" checked={v.kind === k} onChange={() => set({ kind: k })} />
                {t(kindKey[k])}
              </label>
            ))}
          </div>
        </fieldset>
        <p className="hint">{t("impLangHint")}</p>
        <Field label={t("impTextDe")} optional>
          <textarea value={v.textDe} onChange={(e) => set({ textDe: e.target.value })} maxLength={500} rows={3} />
        </Field>
        {word && (
          <Field label={t("impRefDe")} hint={t("impRefHintDe")} optional>
            <input value={v.refDe} onChange={(e) => set({ refDe: e.target.value })} maxLength={80} />
          </Field>
        )}
        <Field label={t("impTextEn")} optional>
          <textarea value={v.textEn} onChange={(e) => set({ textEn: e.target.value })} maxLength={500} rows={3} />
        </Field>
        {word && (
          <Field label={t("impRefEn")} hint={t("impRefHintEn")} optional>
            <input value={v.refEn} onChange={(e) => set({ refEn: e.target.value })} maxLength={80} />
          </Field>
        )}
        {word && <p className="hint">{t("impLicenseHint")}</p>}
        <div className="form-grid">
          <Field label={t("impStartsOn")} optional>
            <input type="date" value={v.startsOn ?? ""} onChange={(e) => set({ startsOn: e.target.value || null })} />
          </Field>
          <Field label={t("impEndsOn")} optional>
            <input type="date" value={v.endsOn ?? ""} onChange={(e) => set({ endsOn: e.target.value || null })} />
          </Field>
        </div>
        <div className="field">
          <label className="check">
            <input type="checkbox" checked={v.active} onChange={(e) => set({ active: e.target.checked })} />
            {t("impActive")}
          </label>
          <span className="hint">{t("impActiveHint")}</span>
        </div>
        <ErrorNote error={error} />
        <div className="actions">
          <button type="button" className="btn secondary" onClick={onClose}>
            {t("cancel")}
          </button>
          <button className="btn primary" disabled={busy}>
            {t("save")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
