export function PageHead({ title, description, actions }) {
  return (
    <div className="rg-page-head">
      <div style={{ flex: 1, minWidth: 0 }}>
        <h1>{title}</h1>
        {description ? <p>{description}</p> : null}
      </div>
      {actions ? <div className="rg-row-wrap">{actions}</div> : null}
    </div>
  );
}
