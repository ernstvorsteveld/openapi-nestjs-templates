# Requirements Document: NestJS Model Generation

## Introduction

This capability defines Custom Templates (`-t`) for the OpenAPI Generator `typescript-nestjs-server` generator so that generated OpenAPI models are emitted as TypeScript classes decorated for runtime transformation and type validation in NestJS applications.

Requirement 1 is strictly scoped to OpenAPI type-level decorators from `class-validator` and `class-transformer`. Value-Constraint Decorators (`minLength`, `maxLength`, `minimum`, `maximum`, `pattern`, and non-date string formats such as `email`, `uuid`, or `uri`) and `@nestjs/swagger` decorators are explicitly out of scope for Requirement 1 and deferred to future requirements.

## Requirements

### Requirement 1: OpenAPI type decorators

**User Story:** As a NestJS API developer using OpenAPI Generator (`typescript-nestjs-server`), I want OpenAPI object schemas to be generated as TypeScript classes annotated with Type-Level Decorators from `class-validator` and `class-transformer`, so that incoming payloads can be transformed into class instances and validated against their declared OpenAPI schema types without manual boilerplate.

#### Acceptance Criteria

1.1. WHEN an OpenAPI object schema is processed, the Model Generator shall generate an exported TypeScript class (instead of a TypeScript interface) containing typed properties corresponding to the schema's declared properties.

1.2. The Model Generator shall emit only Type-Level Decorators from `class-validator` and `class-transformer`, and shall not emit `@nestjs/swagger` decorators or Value-Constraint Decorators (such as `minLength`, `maxLength`, `minimum`, `maximum`, `pattern`, or non-date string formats such as `email`, `uuid`, or `uri`).

1.3. WHEN a Generated Model property has OpenAPI type `string` (excluding `enum`, `date`, and `date-time`), the Model Generator shall decorate the property with `@IsString` from `class-validator` so that string values pass validation and non-string values fail validation.

1.4. WHEN a Generated Model property has OpenAPI type `integer` (excluding `enum`), the Model Generator shall decorate the property with `@IsInt` from `class-validator` so that integer values pass validation and non-integer numbers or non-numeric values fail validation.

1.5. WHEN a Generated Model property has OpenAPI type `number` (excluding `enum`), the Model Generator shall decorate the property with `@IsNumber` from `class-validator` so that numeric values pass validation and non-numeric values fail validation.

1.6. WHEN a Generated Model property has OpenAPI type `boolean`, the Model Generator shall decorate the property with `@IsBoolean` from `class-validator` so that boolean values pass validation and non-boolean values fail validation.

1.7. WHEN a Generated Model property has OpenAPI type `string` with format `date` or `date-time`, the Model Generator shall type the property as `Date` and decorate it with `@Type(() => Date)` from `class-transformer` and `@IsDate` from `class-validator` so that valid ISO date or date-time strings transform into `Date` instances and pass validation while invalid date strings fail validation.

1.8. WHEN a Generated Model property has an OpenAPI `enum` schema (inline or via `$ref`), the Model Generator shall decorate the property with `@IsEnum` from `class-validator` referencing the generated enum definition so that declared enum values pass validation and undeclared values fail validation.

1.9. WHEN a Generated Model property is a Nested Model Reference (`$ref` to an OpenAPI object schema), the Model Generator shall decorate the property with `@ValidateNested` from `class-validator` and `@Type` from `class-transformer` targeting the referenced Generated Model class so that nested plain objects transform into instances of the referenced class and have their own Type-Level Decorators validated.

1.10. WHEN a Generated Model property has OpenAPI type `array` with non-enum primitive (`string` excluding `date` and `date-time`, `integer`, `number`, `boolean`) or `enum` items, the Model Generator shall decorate the property with `@IsArray` and the corresponding element-level `class-validator` type decorator (`each: true`) so that arrays of valid elements pass validation and non-arrays or arrays containing invalid elements fail validation.

1.11. WHEN a Generated Model property has OpenAPI type `array` with `date`/`date-time` or Nested Model Reference items, the Model Generator shall decorate the property with `@IsArray`, `@Type` from `class-transformer` targeting `Date` or the referenced Generated Model class respectively, and `@IsDate` or `@ValidateNested` (`each: true`) from `class-validator` respectively so that each element is transformed and validated.

1.12. WHEN a Generated Model property is a Required Property and not a Nullable Property, the Model Generator shall emit a non-optional, non-nullable TypeScript property whose decorators reject omitted (`undefined`) and `null` values while accepting valid values of the declared type.

1.13. WHEN a Generated Model property is an Optional Property and not a Nullable Property, the Model Generator shall emit an optional TypeScript property (`?`) whose decorators accept omitted (`undefined`) values and valid values of the declared type while rejecting `null`.

1.14. WHEN a Generated Model property is a Required Property and a Nullable Property (`nullable: true`), the Model Generator shall emit a non-optional nullable TypeScript property (`| null`) whose decorators accept `null` and valid values of the declared type while rejecting omitted (`undefined`) values.

1.15. WHEN a Generated Model property is an Optional Property and a Nullable Property (`nullable: true`), the Model Generator shall emit an optional nullable TypeScript property (`?` with `| null`) whose decorators accept omitted (`undefined`), `null`, and valid values of the declared type while rejecting invalid non-null values.

1.16. IF a transformed Generated Model instance contains a property value whose type does not match its declared OpenAPI schema type (including an invalid element in an `array` or an invalid property in a Nested Model Reference), THEN the Generated Model shall fail `class-validator` validation with a validation error targeting the invalid property.
