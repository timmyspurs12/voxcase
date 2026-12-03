import type { PhoneStatement, StatementField } from "./phoneStatement";

function FieldValue({ field }: { field: StatementField }) {
  return (
    <>
      {field.placeholder ? <span className="statement-placeholder">{field.value}</span> : field.value}
      {field.qualifier ? <span className="statement-qualifier"> ({field.qualifier})</span> : null}
    </>
  );
}

function FieldList({ fields, className }: { fields: readonly StatementField[]; className?: string }) {
  return (
    <dl className={className ? `statement-fields ${className}` : "statement-fields"}>
      {fields.map((field) => (
        <div key={field.label}>
          <dt>{field.label}</dt>
          <dd>
            <FieldValue field={field} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** On-screen and printable rendering of a phone intake complaint statement. */
export function PhoneStatementDocument({ statement }: { statement: PhoneStatement }) {
  const headingId = `statement-title-${statement.caseId}`;
  return (
    <article className="document phone-statement" aria-labelledby={headingId}>
      <div className="doc-banner" role="note">
        <b>Draft. Not submitted.</b> {statement.draftNotice}
      </div>

      <h2 id={headingId} className="statement-title">
        {statement.title}
      </h2>

      <FieldList fields={statement.header} className="statement-header" />
      <p className="statement-note">{statement.recipientNote}</p>

      {statement.sections.map((section) => (
        <section key={section.id} className="statement-section" aria-labelledby={`statement-${section.id}`}>
          <h3 id={`statement-${section.id}`}>{section.heading}</h3>
          <p className="statement-note">{section.note}</p>
          {section.fields ? <FieldList fields={section.fields} /> : null}
          {section.text ? <p className="statement-text">{section.text}</p> : null}
          {section.items ? (
            <ul className="statement-items">
              {section.items.map((item, index) => (
                <li key={`${index}-${item.label}`}>
                  {item.label} <span className="statement-qualifier">({item.qualifier})</span>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ))}

      <p className="statement-request">{statement.request}</p>

      <section className="statement-section statement-private" aria-labelledby="statement-private">
        <h3 id="statement-private">{statement.privateSection.heading}</h3>
        <p className="statement-note">{statement.privateSection.intro}</p>
        <dl className="statement-blanks">
          {statement.privateSection.fields.map((label) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                <span className="sr">Left blank for the customer</span>
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <p className="statement-closing">— {statement.closing}</p>
    </article>
  );
}
