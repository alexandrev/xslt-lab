import { useMemo } from "react";
import { parseSvrl } from "../lib/svrl";

// What a Schematron run found, readable at a glance, above the raw SVRL report
// (which stays in the result editor below). Renders nothing when the result is
// not SVRL.
export default function SchematronSummary({ svrl }) {
  const report = useMemo(() => parseSvrl(svrl), [svrl]);
  if (!report) return null;
  const { findings, errors, failedCount, reportCount, firedRules } = report;
  const valid = failedCount === 0 && errors.length === 0;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  return (
    <section className="schematron-summary" aria-label="Schematron validation summary">
      <p className={`schematron-verdict ${valid ? "valid" : "invalid"}`} role="status">
        {valid
          ? "✓ Valid: no failed assertions"
          : `✗ ${plural(failedCount, "failed assertion", "failed assertions")}`}
        {reportCount > 0 && ` · ${plural(reportCount, "successful report", "successful reports")}`}
        <span className="schematron-meta">
          {" "}· {plural(firedRules, "rule fired", "rules fired")}
          {report.phase && report.phase !== "#ALL" ? ` · phase ${report.phase}` : ""}
        </span>
      </p>
      {errors.map((e, i) => (
        <p key={`e${i}`} className="schematron-error">
          Validation error: {e}
        </p>
      ))}
      {findings.length > 0 && (
        <ul className="schematron-findings">
          {findings.map((f, i) => (
            <li key={i} className={`schematron-finding ${f.kind}`}>
              <div className="schematron-finding-head">
                <span className="schematron-kind">
                  {f.kind === "failed-assert" ? "Failed assert" : "Report"}
                </span>
                {f.id && <code className="schematron-id">{f.id}</code>}
                {f.flag && <span className="schematron-tag">flag: {f.flag}</span>}
                {f.role && <span className="schematron-tag">role: {f.role}</span>}
              </div>
              {f.text && <p className="schematron-text">{f.text}</p>}
              {f.location && (
                <p className="schematron-location" title={`test: ${f.test}`}>
                  at <code>{f.location}</code>
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
