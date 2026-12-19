import { useT } from "../i18n";
import { Icon } from "../ui";

/** Built in from BIBLEZ_* at build time (vite.config.ts); empty in builds without them. */
const OPERATOR = __OPERATOR__;

/** The privacy policy, in the app (settings; linked from sign-up). Works offline. */
export function PrivacyScreen() {
  const t = useT();
  const host = OPERATOR.hostingProvider || t("privHostUnknown");
  const address = [OPERATOR.street, [OPERATOR.city, OPERATOR.country].filter(Boolean).join(", ")].filter(Boolean);
  return (
    <article className="stack privacy" style={{ gap: 14, lineHeight: 1.55 }}>
      <div className="row">
        <button type="button" className="icon-btn" onClick={() => history.back()} aria-label={t("back")} style={{ marginLeft: -10 }}>
          <Icon name="back" />
        </button>
      </div>
      <h1>{t("privTitle")}</h1>
      <span className="small muted">{t("privUpdated")}</span>
      <p>{t("privShort")}</p>

      <h2>{t("privControllerTitle")}</h2>
      {OPERATOR.name ? (
        <p data-testid="privacy-operator">
          {OPERATOR.name}
          {address.map((line) => (
            <span key={line}>
              <br />
              {line}
            </span>
          ))}
          {OPERATOR.email && (
            <>
              <br />
              {t("privEmail")} <a href={`mailto:${OPERATOR.email}`}>{OPERATOR.email}</a>
            </>
          )}
        </p>
      ) : (
        <p>
          {t("privControllerElsewhere")} <a href={t("privWebsiteUrl")} target="_blank" rel="noopener noreferrer">{t("privWebsiteUrl").replace(/^https:\/\//, "")}</a>
        </p>
      )}

      <h2>{t("privNoAccountTitle")}</h2>
      <ul className="stack" style={{ gap: 8, paddingLeft: 20, margin: 0 }}>
        <li>{t("privLocal")}</li>
        <li>{t("privNoTracking")}</li>
        <li>{t("privFiles")}</li>
        <li>{t("privWeb", { host })}</li>
        <li>{t("privIos")}</li>
      </ul>

      <h2>{t("privAccountTitle")}</h2>
      <p>{t("privAccount")}</p>
      <p>{t("privAccountData")}</p>
      <p>{t("privAccountBasis")}</p>
      <p>{t("privFaith")}</p>
      <p>{t("privChurch")}</p>
      <p>{t("privMinors")}</p>
      <p>{t("privMail")}</p>
      <p>{t("privRecipients", { host })}</p>
      <p>{t("privOtherServer")}</p>

      <h2>{t("privDeleteTitle")}</h2>
      <p>{t("privDelete")}</p>

      <h2>{t("privRightsTitle")}</h2>
      <p>{t("privRights")}</p>
    </article>
  );
}
