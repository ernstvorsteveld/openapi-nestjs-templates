# Ubiquitous Language Glossary

Shared domain terms used across specifications, templates, generated artifacts, and tests.

| Term | Definition |
| --- | --- |
| Custom Templates | Template files supplied via OpenAPI Generator's `-t` option to customize generated TypeScript model output for `typescript-nestjs-server`. |
| Generated Model | An exported TypeScript class emitted by the Model Generator for an OpenAPI object schema, containing typed properties and Type-Level Decorators. |
| Model Generator | The OpenAPI Generator `typescript-nestjs-server` code generation process configured with Custom Templates. |
| Nested Model Reference | An OpenAPI schema property referencing another OpenAPI object schema via `$ref`, represented as a typed class property requiring nested transformation and validation. |
| Nullable Property | An OpenAPI schema property declared with `nullable: true`, permitting `null` as a valid value in addition to its declared schema type. |
| OpenAPI Specification | The input OpenAPI 3.x document declaring component schemas, property types, formats, enums, arrays, `$ref` references, required properties, and nullability. |
| Optional Property | An OpenAPI schema property omitted from its enclosing schema's `required` list, permitting the property to be absent (`undefined`). |
| Required Property | An OpenAPI schema property included in its enclosing schema's `required` list, which must be present (not `undefined`) on valid payloads. |
| Type-Level Decorator | A `class-validator` or `class-transformer` decorator that enforces or transforms a property's OpenAPI data type, nested structure, array elements, requiredness, or nullability. |
| Value-Constraint Decorator | A `class-validator` decorator enforcing value bounds, lengths, patterns, or non-date string formats (such as `minLength`, `maxLength`, `minimum`, `maximum`, `pattern`, `email`, `uuid`, or `uri`). |
