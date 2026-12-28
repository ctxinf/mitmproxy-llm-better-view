import { useState } from "react";

interface JsonSchemaLike {
  type?: string | string[];
  description?: string;
  properties?: Record<string, JsonSchemaLike>;
  required?: string[];
  items?: JsonSchemaLike;
  enum?: unknown[];
  default?: unknown;
  anyOf?: JsonSchemaLike[];
  oneOf?: JsonSchemaLike[];
  [key: string]: unknown;
}

function SchemaProperty({
  name,
  schema,
  required,
  depth,
}: {
  name: string;
  schema: JsonSchemaLike;
  required: boolean;
  depth: number;
}) {
  const hasChildren = Boolean(
    (schema.properties && Object.keys(schema.properties).length > 0) ||
      (schema.items && schema.items.properties),
  );
  const [open, setOpen] = useState(depth < 1);
  const typeLabel = Array.isArray(schema.type)
    ? schema.type.join(" | ")
    : schema.type || (schema.anyOf ? "anyOf" : schema.oneOf ? "oneOf" : "any");

  return (
    <div className="llm-param-row" style={{ paddingLeft: `${depth * 14}px` }}>
      <div className="llm-param-row__head">
        {hasChildren ? (
          <button
            type="button"
            className="llm-param-toggle"
            onClick={() => setOpen((o) => !o)}
          >
            <span className={`cf-chevron ${open ? "" : "is-collapsed"}`}>▾</span>
          </button>
        ) : (
          <span className="llm-param-bullet" aria-hidden="true" />
        )}
        <code className="llm-param-name">{name}</code>
        <span className="llm-param-type">{typeLabel}</span>
        {required && <span className="llm-param-req">required</span>}
        {schema.default !== undefined && (
          <span className="llm-param-meta">default: {JSON.stringify(schema.default)}</span>
        )}
      </div>

      {schema.description && <p className="llm-param-desc">{schema.description}</p>}

      {Array.isArray(schema.enum) && schema.enum.length > 0 && (
        <div className="llm-param-enum">
          enum: {schema.enum.map((v) => JSON.stringify(v)).join(", ")}
        </div>
      )}

      {hasChildren && open && schema.properties && (
        <div className="llm-param-children">
          {Object.entries(schema.properties).map(([childName, childSchema]) => (
            <SchemaProperty
              key={childName}
              name={childName}
              schema={childSchema}
              required={Array.isArray(schema.required) && schema.required.includes(childName)}
              depth={depth + 1}
            />
          ))}
        </div>
      )}

      {hasChildren && open && schema.items?.properties && (
        <div className="llm-param-children">
          {Object.entries(schema.items.properties).map(([childName, childSchema]) => (
            <SchemaProperty
              key={childName}
              name={`[].${childName}`}
              schema={childSchema}
              required={
                Array.isArray(schema.items?.required) && schema.items.required.includes(childName)
              }
              depth={depth + 1}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// Recursive JSON Schema parameter tree matching original ToolParameters.vue.
export function ToolParameters({ schema }: { schema: unknown }) {
  if (!schema || typeof schema !== "object") return null;
  const obj = schema as JsonSchemaLike;
  const props = obj.properties;
  if (!props || Object.keys(props).length === 0) {
    return <p className="cf-muted llm-param-empty">No parameters</p>;
  }
  const requiredSet = new Set(Array.isArray(obj.required) ? obj.required : []);

  return (
    <div className="llm-param-tree">
      {Object.entries(props).map(([name, propSchema]) => (
        <SchemaProperty
          key={name}
          name={name}
          schema={propSchema}
          required={requiredSet.has(name)}
          depth={0}
        />
      ))}
    </div>
  );
}
