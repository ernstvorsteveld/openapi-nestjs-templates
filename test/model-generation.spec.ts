import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate, type ValidationError } from 'class-validator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  generateAndCompileModels,
  type GeneratedModelsContext,
} from './support/model-generator.harness';

type ModelConstructor = new () => Record<string, unknown>;

const ALLOWED_CLASS_VALIDATOR_IMPORTS = new Set([
  'IsArray',
  'IsBoolean',
  'IsDate',
  'IsEnum',
  'IsInt',
  'IsNumber',
  'IsObject',
  'IsOptional',
  'IsString',
  'ValidateIf',
  'ValidateNested',
]);

const ALLOWED_CLASS_TRANSFORMER_IMPORTS = new Set(['Type']);

const ALLOWED_DECORATORS = new Set([
  ...ALLOWED_CLASS_VALIDATOR_IMPORTS,
  ...ALLOWED_CLASS_TRANSFORMER_IMPORTS,
]);

const FORBIDDEN_VALUE_CONSTRAINT_DECORATORS = [
  'MinLength',
  'MaxLength',
  'Length',
  'Matches',
  'Min',
  'Max',
  'IsEmail',
  'IsUUID',
  'IsUrl',
  'IsPositive',
  'IsNegative',
  'ArrayMinSize',
  'ArrayMaxSize',
  'ArrayUnique',
  'ApiProperty',
  'ApiPropertyOptional',
  'ApiHideProperty',
];

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

function findModelFileName(ctx: GeneratedModelsContext, modelName: string): string {
  const target = `${modelName.replace(/[-_]/g, '').toLowerCase()}.ts`;
  const match = ctx
    .listModelFiles()
    .find((fileName) => fileName.replace(/[-_]/g, '').toLowerCase() === target);
  if (!match) {
    throw new Error(
      `Generated model file for "${modelName}" not found. Available files: ${ctx.listModelFiles().join(', ')}`,
    );
  }
  return match;
}

function getModelConstructor(ctx: GeneratedModelsContext, modelName: string): ModelConstructor {
  const models = ctx.loadModels();
  const ctor = models[modelName];
  expect(
    typeof ctor,
    `Expected generated model "${modelName}" to be exported as a runtime class constructor`,
  ).toBe('function');
  return ctor as ModelConstructor;
}

function findPropertyError(
  errors: ValidationError[],
  property: string,
): ValidationError | undefined {
  return errors.find((error) => error.property === property);
}

function extractNamedImports(source: string, moduleSpecifier: string): string[] {
  const escapedModule = moduleSpecifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(
    `import\\s*\\{([^}]*)\\}\\s*from\\s*['"]${escapedModule}['"]`,
    'g',
  );
  const imports: string[] = [];
  for (const match of source.matchAll(pattern)) {
    const names = match[1]
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0)
      .map((entry) => entry.split(/\s+as\s+/)[0].trim());
    imports.push(...names);
  }
  return imports;
}

function extractDecoratorNames(source: string): string[] {
  const codeOnly = stripComments(source);
  const decorators: string[] = [];
  for (const match of codeOnly.matchAll(/@([A-Za-z_][A-Za-z0-9_]*)\s*\(/g)) {
    decorators.push(match[1]);
  }
  return decorators;
}

function validScalarPrimitivesPayload(): Record<string, unknown> {
  return {
    plainString: 'hello world',
    constrainedString: 'valid_code-123',
    emailAddress: 'developer@example.com',
    externalId: '550e8400-e29b-41d4-a716-446655440000',
    homepageUri: 'https://example.com/docs',
    secretPassword: 's3cr3t-password',
    plainInteger: 42,
    int32Count: 10,
    int64Total: 900719925474099,
    plainNumber: 123.45,
    floatRatio: 0.75,
    doubleAmount: 9999.125,
    isActive: true,
    readOnlyCode: 'RO-001',
  };
}

function validDateModelPayload(): Record<string, unknown> {
  return {
    birthDate: '2024-05-15',
    createdAt: '2024-05-15T10:30:00.000Z',
  };
}

function validEnumModelPayload(): Record<string, unknown> {
  return {
    inlineStringEnum: 'DRAFT',
    inlineIntegerEnum: 10,
    refStringEnum: 'ACTIVE',
    refIntegerEnum: 1,
  };
}

function validNestedReferencePayload(): Record<string, unknown> {
  return {
    orderCode: 'ORD-2026-001',
    shippingAddress: {
      street: '123 Main St',
      city: 'Amsterdam',
      postalCode: '1011AB',
    },
    primaryItem: {
      sku: 'SKU-100',
      quantity: 3,
      unitPrice: 49.95,
    },
  };
}

function validArrayCollectionPayload(): Record<string, unknown> {
  return {
    stringItems: ['alpha', 'beta'],
    emailStringItems: ['dev@example.com', 'ops@example.com'],
    integerItems: [1, 2, 3],
    numberItems: [1.5, 2, -3.25],
    booleanItems: [true, false],
    inlineEnumItems: ['TAG_A', 'TAG_B'],
    refEnumItems: ['ACTIVE', 'PENDING'],
    dateItems: ['2024-05-15', '2025-01-20'],
    dateTimeItems: ['2024-05-15T10:30:00.000Z', '2025-01-20T18:45:00.000Z'],
    nestedModelItems: [
      {
        sku: 'SKU-100',
        quantity: 2,
        unitPrice: 19.95,
      },
      {
        sku: 'SKU-200',
        quantity: 5,
        unitPrice: 9.5,
      },
    ],
  };
}

function extractPropertyBlock(source: string, propertyName: string): string {
  const codeOnly = stripComments(source);
  const classMatch = codeOnly.match(
    /\bexport\s+class\s+[A-Za-z0-9_]+(?:\s+extends\s+[A-Za-z0-9_]+)?\s*\{/,
  );
  if (!classMatch || classMatch.index === undefined) {
    throw new Error(`Class declaration not found when extracting property "${propertyName}"`);
  }
  const classBodyAndTail = codeOnly.slice(classMatch.index + classMatch[0].length);
  const propPattern = new RegExp(
    `([^;]*?(?:^|\\s)${propertyName}\\s*[!?]?\\s*:[^;]+;)`,
    'm',
  );
  const match = classBodyAndTail.match(propPattern);
  if (!match) {
    throw new Error(`Property block for "${propertyName}" not found`);
  }
  return match[1];
}

interface MatrixPropertySpec {
  readonly suffix: string;
  readonly typePattern: string;
  readonly invalidNonNullValue: unknown;
  readonly expectedInvalidConstraint: string;
}

const MATRIX_PROPERTY_SPECS: ReadonlyArray<MatrixPropertySpec> = [
  {
    suffix: 'String',
    typePattern: 'string',
    invalidNonNullValue: 123,
    expectedInvalidConstraint: 'isString',
  },
  {
    suffix: 'Int',
    typePattern: 'number',
    invalidNonNullValue: 1.5,
    expectedInvalidConstraint: 'isInt',
  },
  {
    suffix: 'Number',
    typePattern: 'number',
    invalidNonNullValue: 'not-a-number',
    expectedInvalidConstraint: 'isNumber',
  },
  {
    suffix: 'Bool',
    typePattern: 'boolean',
    invalidNonNullValue: 'true',
    expectedInvalidConstraint: 'isBoolean',
  },
  {
    suffix: 'Date',
    typePattern: 'Date',
    invalidNonNullValue: 'not-a-date',
    expectedInvalidConstraint: 'isDate',
  },
  {
    suffix: 'DateTime',
    typePattern: 'Date',
    invalidNonNullValue: 'not-a-date-time',
    expectedInvalidConstraint: 'isDate',
  },
  {
    suffix: 'InlineEnum',
    typePattern: 'RequiredNullableMatrixModel\\.?[A-Za-z0-9_]+',
    invalidNonNullValue: 'INVALID_ENUM_VALUE',
    expectedInvalidConstraint: 'isEnum',
  },
  {
    suffix: 'RefEnum',
    typePattern: 'SharedStatus',
    invalidNonNullValue: 'INVALID_REF_ENUM',
    expectedInvalidConstraint: 'isEnum',
  },
  {
    suffix: 'Nested',
    typePattern: 'Address',
    invalidNonNullValue: 'not-an-object',
    expectedInvalidConstraint: 'isObject',
  },
  {
    suffix: 'Array',
    typePattern: 'Array<string>',
    invalidNonNullValue: 'not-an-array',
    expectedInvalidConstraint: 'isArray',
  },
];

function validRequiredNullableMatrixPayload(): Record<string, unknown> {
  return {
    reqNonNullString: 'required-string',
    reqNonNullInt: 10,
    reqNonNullNumber: 12.5,
    reqNonNullBool: true,
    reqNonNullDate: '2024-05-15',
    reqNonNullDateTime: '2024-05-15T10:30:00.000Z',
    reqNonNullInlineEnum: 'OPEN',
    reqNonNullRefEnum: 'ACTIVE',
    reqNonNullNested: { street: '123 Main St', city: 'Amsterdam', postalCode: '1011AB' },
    reqNonNullArray: ['one', 'two'],
    optNonNullString: 'optional-string',
    optNonNullInt: 20,
    optNonNullNumber: 25.5,
    optNonNullBool: false,
    optNonNullDate: '2024-06-01',
    optNonNullDateTime: '2024-06-01T12:00:00.000Z',
    optNonNullInlineEnum: 'LOW',
    optNonNullRefEnum: 'INACTIVE',
    optNonNullNested: { street: '456 Canal Rd', city: 'Utrecht', postalCode: '3511AA' },
    optNonNullArray: ['three'],
    reqNullableString: 'req-nullable-string',
    reqNullableInt: 30,
    reqNullableNumber: 33.75,
    reqNullableBool: true,
    reqNullableDate: '2024-07-10',
    reqNullableDateTime: '2024-07-10T08:15:00.000Z',
    reqNullableInlineEnum: 'YES',
    reqNullableRefEnum: 'PENDING',
    reqNullableNested: { street: '789 Park Ave', city: 'Rotterdam', postalCode: '3011AA' },
    reqNullableArray: ['four'],
    optNullableString: 'opt-nullable-string',
    optNullableInt: 40,
    optNullableNumber: 44.25,
    optNullableBool: false,
    optNullableDate: '2024-08-20',
    optNullableDateTime: '2024-08-20T16:45:00.000Z',
    optNullableInlineEnum: 'ENABLED',
    optNullableRefEnum: 'ACTIVE',
    optNullableNested: { street: '101 Harbor Blvd', city: 'Haarlem', postalCode: '2011AA' },
    optNullableArray: ['five'],
  };
}

describe('NestJS Model Generation — Requirement 1: OpenAPI type decorators', () => {
  let generated: GeneratedModelsContext;
  let generatedStringEnums: GeneratedModelsContext;

  beforeAll(() => {
    generated = generateAndCompileModels();
    generatedStringEnums = generateAndCompileModels({ stringEnums: true });
  });

  afterAll(() => {
    generated?.cleanup();
    generatedStringEnums?.cleanup();
  });

  it('1.1: generates exported TypeScript classes (instead of interfaces) with typed properties compiling cleanly under strict tsc', () => {
    expect(generated.compilation.succeeded, generated.compilation.output).toBe(true);
    expect(generated.compilation.exitCode).toBe(0);

    const scalarSource = generated.readModelFile(
      findModelFileName(generated, 'ScalarPrimitivesModel'),
    );
    expect(scalarSource).toMatch(/\bexport\s+class\s+ScalarPrimitivesModel\b/);
    expect(scalarSource).not.toMatch(/\bexport\s+interface\s+ScalarPrimitivesModel\b/);
    expect(scalarSource).toMatch(/\bplainString\s*[!?]?\s*:\s*string\b/);
    expect(scalarSource).toMatch(/\bplainInteger\s*[!?]?\s*:\s*number\b/);
    expect(scalarSource).toMatch(/\bplainNumber\s*[!?]?\s*:\s*number\b/);
    expect(scalarSource).toMatch(/\bisActive\s*[!?]?\s*:\s*boolean\b/);
    expect(scalarSource).toMatch(/\breadonly\s+readOnlyCode\b/);

    for (const objectModel of ['Address', 'OrderItem']) {
      const modelSource = generated.readModelFile(findModelFileName(generated, objectModel));
      expect(modelSource).toMatch(new RegExp(`\\bexport\\s+class\\s+${objectModel}\\b`));
      expect(modelSource).not.toMatch(new RegExp(`\\bexport\\s+interface\\s+${objectModel}\\b`));
    }

    const ScalarPrimitivesModel = getModelConstructor(generated, 'ScalarPrimitivesModel');
    const Address = getModelConstructor(generated, 'Address');
    const OrderItem = getModelConstructor(generated, 'OrderItem');

    const payload = validScalarPrimitivesPayload();
    const scalarInstance = plainToInstance(ScalarPrimitivesModel, payload);
    expect(scalarInstance).toBeInstanceOf(ScalarPrimitivesModel);
    expect(scalarInstance.plainString).toBe(payload.plainString);
    expect(scalarInstance.plainInteger).toBe(payload.plainInteger);
    expect(scalarInstance.plainNumber).toBe(payload.plainNumber);
    expect(scalarInstance.isActive).toBe(payload.isActive);

    const addressInstance = plainToInstance(Address, {
      street: '123 Main St',
      city: 'Amsterdam',
      postalCode: '1011AB',
    });
    expect(addressInstance).toBeInstanceOf(Address);
    expect(addressInstance.city).toBe('Amsterdam');

    const orderItemInstance = plainToInstance(OrderItem, {
      sku: 'SKU-100',
      quantity: 2,
      unitPrice: 19.95,
    });
    expect(orderItemInstance).toBeInstanceOf(OrderItem);
    expect(orderItemInstance.sku).toBe('SKU-100');
  });

  it('1.2: emits only allow-listed class-validator and class-transformer Type-Level Decorators with zero @nestjs/swagger or Value-Constraint Decorators', async () => {
    const scalarSource = generated.readModelFile(
      findModelFileName(generated, 'ScalarPrimitivesModel'),
    );
    const scalarDecorators = extractDecoratorNames(scalarSource);
    expect(scalarDecorators).toContain('IsString');
    expect(scalarDecorators).toContain('IsInt');
    expect(scalarDecorators).toContain('IsNumber');
    expect(scalarDecorators).toContain('IsBoolean');

    const allFiles = generated.readAllModelFiles();
    for (const [fileName, source] of Object.entries(allFiles)) {
      const codeOnly = stripComments(source);
      expect(codeOnly, `${fileName} must not import or reference @nestjs/swagger`).not.toContain(
        '@nestjs/swagger',
      );

      const cvImports = extractNamedImports(codeOnly, 'class-validator');
      for (const imported of cvImports) {
        expect(
          ALLOWED_CLASS_VALIDATOR_IMPORTS.has(imported),
          `${fileName} imported non-allow-listed class-validator symbol "${imported}"`,
        ).toBe(true);
      }

      const ctImports = extractNamedImports(codeOnly, 'class-transformer');
      for (const imported of ctImports) {
        expect(
          ALLOWED_CLASS_TRANSFORMER_IMPORTS.has(imported),
          `${fileName} imported non-allow-listed class-transformer symbol "${imported}"`,
        ).toBe(true);
      }

      const decorators = extractDecoratorNames(source);
      for (const decorator of decorators) {
        expect(
          ALLOWED_DECORATORS.has(decorator),
          `${fileName} emitted non-allow-listed decorator "@${decorator}"`,
        ).toBe(true);
        expect(
          FORBIDDEN_VALUE_CONSTRAINT_DECORATORS.includes(decorator),
          `${fileName} emitted forbidden decorator "@${decorator}"`,
        ).toBe(false);
      }
    }

    for (const nonDecoratedModel of ['SharedStatus', 'PriorityLevel']) {
      const source = stripComments(
        generated.readModelFile(findModelFileName(generated, nonDecoratedModel)),
      );
      expect(
        source,
        `${nonDecoratedModel} must omit class-validator imports`,
      ).not.toContain('class-validator');
      expect(
        source,
        `${nonDecoratedModel} must omit class-transformer imports`,
      ).not.toContain('class-transformer');
    }

    const ScalarPrimitivesModel = getModelConstructor(generated, 'ScalarPrimitivesModel');
    const outOfConstraintPayload = {
      ...validScalarPrimitivesPayload(),
      constrainedString: '!',
      emailAddress: 'not-an-email',
      externalId: 'not-a-uuid',
      homepageUri: 'not-a-uri',
      secretPassword: 'x',
      plainInteger: -500,
      int32Count: 9999,
      plainNumber: -42.5,
    };
    const instance = plainToInstance(ScalarPrimitivesModel, outOfConstraintPayload);
    const errors = await validate(instance);
    expect(errors).toEqual([]);
  });

  it('1.3: decorates OpenAPI string properties (plain, constrained, email, uuid, uri, password) with @IsString so valid strings pass and non-strings fail validation', async () => {
    const ScalarPrimitivesModel = getModelConstructor(generated, 'ScalarPrimitivesModel');

    const validInstance = plainToInstance(ScalarPrimitivesModel, validScalarPrimitivesPayload());
    expect(await validate(validInstance)).toEqual([]);

    const stringProperties = [
      'plainString',
      'constrainedString',
      'emailAddress',
      'externalId',
      'homepageUri',
      'secretPassword',
      'readOnlyCode',
    ] as const;

    for (const prop of stringProperties) {
      for (const invalidValue of [123, true, { value: 'not-a-string' }]) {
        const invalidInstance = plainToInstance(ScalarPrimitivesModel, {
          ...validScalarPrimitivesPayload(),
          [prop]: invalidValue,
        });
        const errors = await validate(invalidInstance);
        const propError = findPropertyError(errors, prop);
        expect(
          propError,
          `Expected ValidationError on string property "${prop}" for value ${JSON.stringify(invalidValue)}`,
        ).toBeDefined();
        expect(propError?.constraints).toHaveProperty('isString');
      }
    }
  });

  it('1.4: decorates OpenAPI integer properties (unformatted, int32, int64) with @IsInt so integers pass and floats or non-numbers fail validation', async () => {
    const ScalarPrimitivesModel = getModelConstructor(generated, 'ScalarPrimitivesModel');

    const validInstance = plainToInstance(ScalarPrimitivesModel, {
      ...validScalarPrimitivesPayload(),
      plainInteger: 0,
      int32Count: -25,
      int64Total: 123456789012,
    });
    expect(await validate(validInstance)).toEqual([]);

    const integerProperties = ['plainInteger', 'int32Count', 'int64Total'] as const;

    for (const prop of integerProperties) {
      for (const invalidValue of [1.5, '42', true]) {
        const invalidInstance = plainToInstance(ScalarPrimitivesModel, {
          ...validScalarPrimitivesPayload(),
          [prop]: invalidValue,
        });
        const errors = await validate(invalidInstance);
        const propError = findPropertyError(errors, prop);
        expect(
          propError,
          `Expected ValidationError on integer property "${prop}" for value ${JSON.stringify(invalidValue)}`,
        ).toBeDefined();
        expect(propError?.constraints).toHaveProperty('isInt');
      }
    }
  });

  it('1.5: decorates OpenAPI number properties (unformatted, float, double) with @IsNumber so numeric values pass and non-numbers fail validation', async () => {
    const ScalarPrimitivesModel = getModelConstructor(generated, 'ScalarPrimitivesModel');

    const validInstance = plainToInstance(ScalarPrimitivesModel, {
      ...validScalarPrimitivesPayload(),
      plainNumber: 0,
      floatRatio: -3.5,
      doubleAmount: 42,
    });
    expect(await validate(validInstance)).toEqual([]);

    const numberProperties = ['plainNumber', 'floatRatio', 'doubleAmount'] as const;

    for (const prop of numberProperties) {
      for (const invalidValue of ['3.14', false, { amount: 1 }]) {
        const invalidInstance = plainToInstance(ScalarPrimitivesModel, {
          ...validScalarPrimitivesPayload(),
          [prop]: invalidValue,
        });
        const errors = await validate(invalidInstance);
        const propError = findPropertyError(errors, prop);
        expect(
          propError,
          `Expected ValidationError on number property "${prop}" for value ${JSON.stringify(invalidValue)}`,
        ).toBeDefined();
        expect(propError?.constraints).toHaveProperty('isNumber');
      }
    }
  });

  it('1.6: decorates OpenAPI boolean properties with @IsBoolean so booleans pass and non-booleans fail validation', async () => {
    const ScalarPrimitivesModel = getModelConstructor(generated, 'ScalarPrimitivesModel');

    for (const validValue of [true, false]) {
      const validInstance = plainToInstance(ScalarPrimitivesModel, {
        ...validScalarPrimitivesPayload(),
        isActive: validValue,
      });
      expect(await validate(validInstance)).toEqual([]);
    }

    for (const invalidValue of ['true', 1, 0, { flag: true }]) {
      const invalidInstance = plainToInstance(ScalarPrimitivesModel, {
        ...validScalarPrimitivesPayload(),
        isActive: invalidValue,
      });
      const errors = await validate(invalidInstance);
      const propError = findPropertyError(errors, 'isActive');
      expect(
        propError,
        `Expected ValidationError on boolean property "isActive" for value ${JSON.stringify(invalidValue)}`,
      ).toBeDefined();
      expect(propError?.constraints).toHaveProperty('isBoolean');
    }
  });

  it('1.7: types OpenAPI date and date-time string properties as Date with @Type(() => Date) and @IsDate so valid ISO strings transform into Date instances and invalid dates fail validation', async () => {
    const dateSource = stripComments(
      generated.readModelFile(findModelFileName(generated, 'DateModel')),
    );
    expect(dateSource).toMatch(/\bbirthDate\s*[!?]?\s*:\s*Date\b/);
    expect(dateSource).toMatch(/\bcreatedAt\s*[!?]?\s*:\s*Date\b/);
    expect(dateSource).toMatch(/@Type\s*\(\s*\(\)\s*=>\s*Date\s*\)/);
    expect(dateSource).toMatch(/@IsDate\s*\(\s*\)/);

    const dateDecorators = extractDecoratorNames(dateSource);
    expect(dateDecorators.filter((decorator) => decorator === 'Type').length).toBe(2);
    expect(dateDecorators.filter((decorator) => decorator === 'IsDate').length).toBe(2);
    expect(dateDecorators).not.toContain('IsString');

    const DateModel = getModelConstructor(generated, 'DateModel');
    const validInstance = plainToInstance(DateModel, validDateModelPayload());
    expect(validInstance).toBeInstanceOf(DateModel);
    expect(validInstance.birthDate).toBeInstanceOf(Date);
    expect(validInstance.createdAt).toBeInstanceOf(Date);
    expect((validInstance.birthDate as Date).toISOString().startsWith('2024-05-15')).toBe(true);
    expect((validInstance.createdAt as Date).toISOString()).toBe('2024-05-15T10:30:00.000Z');
    expect(await validate(validInstance)).toEqual([]);

    const dateProperties = ['birthDate', 'createdAt'] as const;
    for (const prop of dateProperties) {
      for (const invalidValue of ['not-a-date', '', '2024-13-45T99:00:00Z', { date: '2024-05-15' }]) {
        const invalidInstance = plainToInstance(DateModel, {
          ...validDateModelPayload(),
          [prop]: invalidValue,
        });
        const errors = await validate(invalidInstance);
        const propError = findPropertyError(errors, prop);
        expect(
          propError,
          `Expected ValidationError on date property "${prop}" for value ${JSON.stringify(invalidValue)}`,
        ).toBeDefined();
        expect(propError?.constraints).toHaveProperty('isDate');
      }
    }
  });

  it('1.8: decorates inline and $ref enum properties with @IsEnum in both stringEnums=false (preserving Model.EnumName namespace compatibility) and stringEnums=true modes', async () => {
    expect(generated.compilation.succeeded, generated.compilation.output).toBe(true);
    expect(
      generatedStringEnums.compilation.succeeded,
      generatedStringEnums.compilation.output,
    ).toBe(true);

    // Default mode (stringEnums=false): verify Model.EnumName namespace compatibility
    const defaultEnumSource = stripComments(
      generated.readModelFile(findModelFileName(generated, 'EnumModel')),
    );
    expect(defaultEnumSource).toMatch(/\bexport\s+namespace\s+EnumModel\b/);
    const defaultStringEnumMatch = defaultEnumSource.match(
      /\binlineStringEnum\s*[!?]?\s*:\s*EnumModel\.([A-Za-z0-9_]+)\b/,
    );
    const defaultStringEnumName = defaultStringEnumMatch?.[1] ?? '';
    expect(
      defaultStringEnumName,
      'Expected inlineStringEnum to be typed as EnumModel.<EnumName> in default stringEnums=false mode',
    ).not.toBe('');
    const defaultIntEnumMatch = defaultEnumSource.match(
      /\binlineIntegerEnum\s*[!?]?\s*:\s*EnumModel\.([A-Za-z0-9_]+)\b/,
    );
    const defaultIntEnumName = defaultIntEnumMatch?.[1] ?? '';
    expect(
      defaultIntEnumName,
      'Expected inlineIntegerEnum to be typed as EnumModel.<EnumName> in default stringEnums=false mode',
    ).not.toBe('');

    const DefaultEnumModel = getModelConstructor(generated, 'EnumModel');
    const defaultNamespace = DefaultEnumModel as unknown as Record<string, Record<string, unknown>>;
    expect(defaultNamespace[defaultStringEnumName]).toBeDefined();
    expect(Object.values(defaultNamespace[defaultStringEnumName])).toEqual(
      expect.arrayContaining(['DRAFT', 'PUBLISHED', 'ARCHIVED']),
    );
    expect(defaultNamespace[defaultIntEnumName]).toBeDefined();
    expect(Object.values(defaultNamespace[defaultIntEnumName])).toEqual(
      expect.arrayContaining([10, 20, 30]),
    );

    // stringEnums=true mode: verify exported TS enums and Model.EnumName namespace compatibility
    const stringEnumsSource = stripComments(
      generatedStringEnums.readModelFile(findModelFileName(generatedStringEnums, 'EnumModel')),
    );
    const stringModeStringEnumMatch = stringEnumsSource.match(
      /\binlineStringEnum\s*[!?]?\s*:\s*EnumModel\.?([A-Za-z0-9_]+)\b/,
    );
    const stringModeStringEnumMember = stringModeStringEnumMatch?.[1] ?? '';
    expect(
      stringModeStringEnumMember,
      'Expected inlineStringEnum to reference an EnumModel enum type in stringEnums=true mode',
    ).not.toBe('');
    const stringModeIntEnumMatch = stringEnumsSource.match(
      /\binlineIntegerEnum\s*[!?]?\s*:\s*EnumModel\.?([A-Za-z0-9_]+)\b/,
    );
    const stringModeIntEnumMember = stringModeIntEnumMatch?.[1] ?? '';
    expect(
      stringModeIntEnumMember,
      'Expected inlineIntegerEnum to reference an EnumModel enum type in stringEnums=true mode',
    ).not.toBe('');

    const topLevelStringEnumName = `EnumModel${stringModeStringEnumMember}`;
    const topLevelIntEnumName = `EnumModel${stringModeIntEnumMember}`;
    expect(stringEnumsSource).toMatch(new RegExp(`\\bexport\\s+enum\\s+${topLevelStringEnumName}\\b`));
    expect(stringEnumsSource).toMatch(new RegExp(`\\bexport\\s+enum\\s+${topLevelIntEnumName}\\b`));

    const stringEnumModels = generatedStringEnums.loadModels();
    const StringEnumsModel = getModelConstructor(generatedStringEnums, 'EnumModel');
    const stringEnumsNamespace = StringEnumsModel as unknown as Record<
      string,
      Record<string, unknown>
    >;
    const topLevelStringEnum = stringEnumModels[topLevelStringEnumName] as
      | Record<string, unknown>
      | undefined;
    const topLevelIntEnum = stringEnumModels[topLevelIntEnumName] as
      | Record<string, unknown>
      | undefined;
    expect(topLevelStringEnum).toBeDefined();
    expect(Object.values(topLevelStringEnum ?? {})).toEqual(
      expect.arrayContaining(['DRAFT', 'PUBLISHED', 'ARCHIVED']),
    );
    expect(stringEnumsNamespace[stringModeStringEnumMember]).toBe(topLevelStringEnum);
    expect(topLevelIntEnum).toBeDefined();
    expect(Object.values(topLevelIntEnum ?? {})).toEqual(expect.arrayContaining([10, 20, 30]));
    expect(stringEnumsNamespace[stringModeIntEnumMember]).toBe(topLevelIntEnum);

    // Behavioral validation across both stringEnums=false and stringEnums=true
    const modeCases: ReadonlyArray<{ mode: string; ctx: GeneratedModelsContext }> = [
      { mode: 'stringEnums=false', ctx: generated },
      { mode: 'stringEnums=true', ctx: generatedStringEnums },
    ];

    for (const { mode, ctx } of modeCases) {
      const enumSource = stripComments(ctx.readModelFile(findModelFileName(ctx, 'EnumModel')));
      expect(enumSource, `[${mode}] refStringEnum should be typed as SharedStatus`).toMatch(
        /\brefStringEnum\s*[!?]?\s*:\s*SharedStatus\b/,
      );
      expect(enumSource, `[${mode}] refIntegerEnum should be typed as PriorityLevel`).toMatch(
        /\brefIntegerEnum\s*[!?]?\s*:\s*PriorityLevel\b/,
      );
      expect(enumSource, `[${mode}] refStringEnum should emit @IsEnum(SharedStatus)`).toMatch(
        /@IsEnum\s*\(\s*SharedStatus\s*\)/,
      );
      expect(enumSource, `[${mode}] refIntegerEnum should emit @IsEnum(PriorityLevel)`).toMatch(
        /@IsEnum\s*\(\s*PriorityLevel\s*\)/,
      );

      const enumDecorators = extractDecoratorNames(enumSource);
      expect(
        enumDecorators.filter((decorator) => decorator === 'IsEnum').length,
        `[${mode}] expected 4 @IsEnum decorators on EnumModel`,
      ).toBe(4);
      expect(enumDecorators, `[${mode}] enum properties must not emit @IsString`).not.toContain(
        'IsString',
      );
      expect(enumDecorators, `[${mode}] enum properties must not emit @IsInt`).not.toContain(
        'IsInt',
      );
      expect(enumDecorators, `[${mode}] enum properties must not emit @IsNumber`).not.toContain(
        'IsNumber',
      );

      const EnumModel = getModelConstructor(ctx, 'EnumModel');

      const validPayloads = [
        {
          inlineStringEnum: 'DRAFT',
          inlineIntegerEnum: 10,
          refStringEnum: 'ACTIVE',
          refIntegerEnum: 1,
        },
        {
          inlineStringEnum: 'PUBLISHED',
          inlineIntegerEnum: 20,
          refStringEnum: 'INACTIVE',
          refIntegerEnum: 2,
        },
        {
          inlineStringEnum: 'ARCHIVED',
          inlineIntegerEnum: 30,
          refStringEnum: 'PENDING',
          refIntegerEnum: 3,
        },
      ];

      for (const payload of validPayloads) {
        const validInstance = plainToInstance(EnumModel, payload);
        expect(validInstance).toBeInstanceOf(EnumModel);
        expect(
          await validate(validInstance),
          `[${mode}] expected valid enum payload ${JSON.stringify(payload)} to pass`,
        ).toEqual([]);
      }

      const invalidCases: ReadonlyArray<{ property: string; invalidValues: unknown[] }> = [
        { property: 'inlineStringEnum', invalidValues: ['UNKNOWN', 'draft', 10] },
        { property: 'inlineIntegerEnum', invalidValues: [99, '10', 'DRAFT'] },
        { property: 'refStringEnum', invalidValues: ['DELETED', 'active', 1] },
        { property: 'refIntegerEnum', invalidValues: [4, 0, '1', 'ACTIVE'] },
      ];

      for (const { property, invalidValues } of invalidCases) {
        for (const invalidValue of invalidValues) {
          const invalidInstance = plainToInstance(EnumModel, {
            ...validEnumModelPayload(),
            [property]: invalidValue,
          });
          const errors = await validate(invalidInstance);
          const propError = findPropertyError(errors, property);
          expect(
            propError,
            `[${mode}] Expected ValidationError on enum property "${property}" for value ${JSON.stringify(invalidValue)}`,
          ).toBeDefined();
          expect(propError?.constraints).toHaveProperty('isEnum');
        }
      }
    }
  });

  it('1.9: decorates Nested Model Reference properties with @ValidateNested, @IsObject, and @Type targeting the referenced class so nested objects transform into class instances and validate nested rules', async () => {
    const nestedSource = stripComments(
      generated.readModelFile(findModelFileName(generated, 'NestedReferenceModel')),
    );
    expect(nestedSource).toMatch(/\bshippingAddress\s*[!?]?\s*:\s*Address\b/);
    expect(nestedSource).toMatch(/\bprimaryItem\s*[!?]?\s*:\s*OrderItem\b/);
    expect(nestedSource).toMatch(/@ValidateNested\s*\(\s*\)/);
    expect(nestedSource).toMatch(/@IsObject\s*\(\s*\)/);
    expect(nestedSource).toMatch(/@Type\s*\(\s*\(\)\s*=>\s*Address\s*\)/);
    expect(nestedSource).toMatch(/@Type\s*\(\s*\(\)\s*=>\s*OrderItem\s*\)/);

    const NestedReferenceModel = getModelConstructor(generated, 'NestedReferenceModel');
    const Address = getModelConstructor(generated, 'Address');
    const OrderItem = getModelConstructor(generated, 'OrderItem');

    const validInstance = plainToInstance(NestedReferenceModel, validNestedReferencePayload());
    expect(validInstance).toBeInstanceOf(NestedReferenceModel);
    expect(validInstance.shippingAddress).toBeInstanceOf(Address);
    expect(validInstance.primaryItem).toBeInstanceOf(OrderItem);
    expect((validInstance.shippingAddress as Record<string, unknown>).city).toBe('Amsterdam');
    expect((validInstance.primaryItem as Record<string, unknown>).sku).toBe('SKU-100');
    expect(await validate(validInstance)).toEqual([]);

    const nestedProperties = ['shippingAddress', 'primaryItem'] as const;
    for (const prop of nestedProperties) {
      for (const invalidValue of ['not-an-object', 42, true, [], [{ street: '123 Main St' }]]) {
        const invalidInstance = plainToInstance(NestedReferenceModel, {
          ...validNestedReferencePayload(),
          [prop]: invalidValue,
        });
        const errors = await validate(invalidInstance);
        const propError = findPropertyError(errors, prop);
        expect(
          propError,
          `Expected ValidationError on nested model property "${prop}" for value ${JSON.stringify(invalidValue)}`,
        ).toBeDefined();
        expect(propError?.constraints).toHaveProperty('isObject');
      }
    }

    const invalidAddressInstance = plainToInstance(NestedReferenceModel, {
      ...validNestedReferencePayload(),
      shippingAddress: {
        street: 123,
        city: 'Amsterdam',
        postalCode: false,
      },
    });
    expect(invalidAddressInstance.shippingAddress).toBeInstanceOf(Address);
    const addressErrors = await validate(invalidAddressInstance);
    const shippingError = findPropertyError(addressErrors, 'shippingAddress');
    expect(shippingError).toBeDefined();
    const streetError = findPropertyError(shippingError?.children ?? [], 'street');
    expect(streetError).toBeDefined();
    expect(streetError?.constraints).toHaveProperty('isString');
    const postalCodeError = findPropertyError(shippingError?.children ?? [], 'postalCode');
    expect(postalCodeError).toBeDefined();
    expect(postalCodeError?.constraints).toHaveProperty('isString');

    const invalidItemInstance = plainToInstance(NestedReferenceModel, {
      ...validNestedReferencePayload(),
      primaryItem: {
        sku: 'SKU-100',
        quantity: 2.5,
        unitPrice: 'free',
      },
    });
    expect(invalidItemInstance.primaryItem).toBeInstanceOf(OrderItem);
    const itemErrors = await validate(invalidItemInstance);
    const primaryItemError = findPropertyError(itemErrors, 'primaryItem');
    expect(primaryItemError).toBeDefined();
    const quantityError = findPropertyError(primaryItemError?.children ?? [], 'quantity');
    expect(quantityError).toBeDefined();
    expect(quantityError?.constraints).toHaveProperty('isInt');
    const unitPriceError = findPropertyError(primaryItemError?.children ?? [], 'unitPrice');
    expect(unitPriceError).toBeDefined();
    expect(unitPriceError?.constraints).toHaveProperty('isNumber');
  });

  it('1.10: decorates primitive and enum array properties with @IsArray and element-level each: true decorators in both stringEnums=false and stringEnums=true modes', async () => {
    expect(generated.compilation.succeeded, generated.compilation.output).toBe(true);
    expect(
      generatedStringEnums.compilation.succeeded,
      generatedStringEnums.compilation.output,
    ).toBe(true);

    // Default mode (stringEnums=false): verify pre-class inline enum values & namespace compatibility
    const defaultArraySource = stripComments(
      generated.readModelFile(findModelFileName(generated, 'ArrayCollectionModel')),
    );
    expect(defaultArraySource).toMatch(/\bexport\s+namespace\s+ArrayCollectionModel\b/);
    const defaultInlineEnumMatch = defaultArraySource.match(
      /\binlineEnumItems\s*[!?]?\s*:\s*Array<ArrayCollectionModel\.([A-Za-z0-9_]+)>/,
    );
    const defaultInlineEnumName = defaultInlineEnumMatch?.[1] ?? '';
    expect(
      defaultInlineEnumName,
      'Expected inlineEnumItems to be typed as Array<ArrayCollectionModel.<EnumName>> in default stringEnums=false mode',
    ).not.toBe('');
    expect(defaultArraySource).toMatch(
      new RegExp(
        `@IsEnum\\s*\\(\\s*ArrayCollectionModel${defaultInlineEnumName}Values\\s*,\\s*\\{\\s*each\\s*:\\s*true\\s*\\}\\s*\\)`,
      ),
    );

    const DefaultArrayModel = getModelConstructor(generated, 'ArrayCollectionModel');
    const defaultNamespace = DefaultArrayModel as unknown as Record<
      string,
      Record<string, unknown>
    >;
    expect(defaultNamespace[defaultInlineEnumName]).toBeDefined();
    expect(Object.values(defaultNamespace[defaultInlineEnumName])).toEqual(
      expect.arrayContaining(['TAG_A', 'TAG_B', 'TAG_C']),
    );

    // stringEnums=true mode: verify exported TS enum & namespace compatibility for inline enum arrays
    const stringEnumsArraySource = stripComments(
      generatedStringEnums.readModelFile(
        findModelFileName(generatedStringEnums, 'ArrayCollectionModel'),
      ),
    );
    const stringModeInlineEnumMatch = stringEnumsArraySource.match(
      /\binlineEnumItems\s*[!?]?\s*:\s*Array<ArrayCollectionModel\.?([A-Za-z0-9_]+)>/,
    );
    const stringModeInlineEnumMember = stringModeInlineEnumMatch?.[1] ?? '';
    expect(
      stringModeInlineEnumMember,
      'Expected inlineEnumItems to reference an ArrayCollectionModel enum type in stringEnums=true mode',
    ).not.toBe('');

    const topLevelInlineEnumName = `ArrayCollectionModel${stringModeInlineEnumMember}`;
    expect(stringEnumsArraySource).toMatch(
      new RegExp(`\\bexport\\s+enum\\s+${topLevelInlineEnumName}\\b`),
    );
    expect(stringEnumsArraySource).toMatch(
      new RegExp(
        `@IsEnum\\s*\\(\\s*${topLevelInlineEnumName}\\s*,\\s*\\{\\s*each\\s*:\\s*true\\s*\\}\\s*\\)`,
      ),
    );

    const stringEnumModels = generatedStringEnums.loadModels();
    const StringEnumsArrayModel = getModelConstructor(
      generatedStringEnums,
      'ArrayCollectionModel',
    );
    const stringEnumsNamespace = StringEnumsArrayModel as unknown as Record<
      string,
      Record<string, unknown>
    >;
    const topLevelInlineEnum = stringEnumModels[topLevelInlineEnumName] as
      | Record<string, unknown>
      | undefined;
    expect(topLevelInlineEnum).toBeDefined();
    expect(Object.values(topLevelInlineEnum ?? {})).toEqual(
      expect.arrayContaining(['TAG_A', 'TAG_B', 'TAG_C']),
    );
    expect(stringEnumsNamespace[stringModeInlineEnumMember]).toBe(topLevelInlineEnum);

    // Decorator & behavioral validation across both stringEnums=false and stringEnums=true
    const modeCases: ReadonlyArray<{ mode: string; ctx: GeneratedModelsContext }> = [
      { mode: 'stringEnums=false', ctx: generated },
      { mode: 'stringEnums=true', ctx: generatedStringEnums },
    ];

    for (const { mode, ctx } of modeCases) {
      const arraySource = stripComments(
        ctx.readModelFile(findModelFileName(ctx, 'ArrayCollectionModel')),
      );

      expect(arraySource, `[${mode}] stringItems should be typed as Array<string>`).toMatch(
        /\bstringItems\s*[!?]?\s*:\s*Array<string>/,
      );
      expect(arraySource, `[${mode}] emailStringItems should be typed as Array<string>`).toMatch(
        /\bemailStringItems\s*[!?]?\s*:\s*Array<string>/,
      );
      expect(arraySource, `[${mode}] integerItems should be typed as Array<number>`).toMatch(
        /\bintegerItems\s*[!?]?\s*:\s*Array<number>/,
      );
      expect(arraySource, `[${mode}] numberItems should be typed as Array<number>`).toMatch(
        /\bnumberItems\s*[!?]?\s*:\s*Array<number>/,
      );
      expect(arraySource, `[${mode}] booleanItems should be typed as Array<boolean>`).toMatch(
        /\bbooleanItems\s*[!?]?\s*:\s*Array<boolean>/,
      );
      expect(arraySource, `[${mode}] refEnumItems should be typed as Array<SharedStatus>`).toMatch(
        /\brefEnumItems\s*[!?]?\s*:\s*Array<SharedStatus>/,
      );

      expect(arraySource, `[${mode}] expected @IsArray() decorators`).toMatch(/@IsArray\s*\(\s*\)/);
      expect(
        arraySource.match(/@IsString\s*\(\s*\{\s*each\s*:\s*true\s*\}\s*\)/g)?.length ?? 0,
        `[${mode}] expected 2 @IsString({ each: true }) decorators for stringItems and emailStringItems`,
      ).toBe(2);
      expect(arraySource, `[${mode}] expected @IsInt({ each: true })`).toMatch(
        /@IsInt\s*\(\s*\{\s*each\s*:\s*true\s*\}\s*\)/,
      );
      expect(arraySource, `[${mode}] expected @IsNumber({}, { each: true })`).toMatch(
        /@IsNumber\s*\(\s*\{\s*\}\s*,\s*\{\s*each\s*:\s*true\s*\}\s*\)/,
      );
      expect(arraySource, `[${mode}] expected @IsBoolean({ each: true })`).toMatch(
        /@IsBoolean\s*\(\s*\{\s*each\s*:\s*true\s*\}\s*\)/,
      );
      expect(
        arraySource,
        `[${mode}] expected @IsEnum(SharedStatus, { each: true })`,
      ).toMatch(/@IsEnum\s*\(\s*SharedStatus\s*,\s*\{\s*each\s*:\s*true\s*\}\s*\)/);

      const arrayDecorators = extractDecoratorNames(arraySource);
      expect(
        arrayDecorators.filter((decorator) => decorator === 'IsArray').length,
        `[${mode}] expected 10 @IsArray decorators on ArrayCollectionModel`,
      ).toBe(10);
      expect(
        arrayDecorators,
        `[${mode}] must not emit Value-Constraint Decorator @IsEmail`,
      ).not.toContain('IsEmail');
      expect(
        arrayDecorators,
        `[${mode}] must not emit Value-Constraint Decorator @MinLength`,
      ).not.toContain('MinLength');

      const ArrayCollectionModel = getModelConstructor(ctx, 'ArrayCollectionModel');

      const validInstance = plainToInstance(ArrayCollectionModel, validArrayCollectionPayload());
      expect(validInstance).toBeInstanceOf(ArrayCollectionModel);
      expect(
        await validate(validInstance),
        `[${mode}] expected valid primitive/enum array payload to pass`,
      ).toEqual([]);

      // emailStringItems must accept any string without enforcing email format or minLength
      const outOfConstraintEmailStrings = plainToInstance(ArrayCollectionModel, {
        ...validArrayCollectionPayload(),
        emailStringItems: ['x', 'not-an-email'],
      });
      expect(
        await validate(outOfConstraintEmailStrings),
        `[${mode}] expected emailStringItems to accept arbitrary strings without Value-Constraint Decorators`,
      ).toEqual([]);

      // Empty arrays are valid arrays
      const emptyArraysInstance = plainToInstance(ArrayCollectionModel, {
        ...validArrayCollectionPayload(),
        stringItems: [],
        emailStringItems: [],
        integerItems: [],
        numberItems: [],
        booleanItems: [],
        inlineEnumItems: [],
        refEnumItems: [],
      });
      expect(
        await validate(emptyArraysInstance),
        `[${mode}] expected empty primitive/enum arrays to pass`,
      ).toEqual([]);

      const primitiveAndEnumArrayProps = [
        'stringItems',
        'emailStringItems',
        'integerItems',
        'numberItems',
        'booleanItems',
        'inlineEnumItems',
        'refEnumItems',
      ] as const;

      for (const prop of primitiveAndEnumArrayProps) {
        for (const nonArrayValue of ['not-an-array', 42, true, { item: 'value' }]) {
          const invalidInstance = plainToInstance(ArrayCollectionModel, {
            ...validArrayCollectionPayload(),
            [prop]: nonArrayValue,
          });
          const errors = await validate(invalidInstance);
          const propError = findPropertyError(errors, prop);
          expect(
            propError,
            `[${mode}] Expected ValidationError on array property "${prop}" for non-array value ${JSON.stringify(nonArrayValue)}`,
          ).toBeDefined();
          expect(propError?.constraints).toHaveProperty('isArray');
        }
      }

      const invalidElementCases: ReadonlyArray<{
        property: string;
        expectedConstraint: string;
        invalidArrays: unknown[][];
      }> = [
        {
          property: 'stringItems',
          expectedConstraint: 'isString',
          invalidArrays: [['ok', 123], [true], [{ value: 'a' }]],
        },
        {
          property: 'emailStringItems',
          expectedConstraint: 'isString',
          invalidArrays: [['x', 456], [false]],
        },
        {
          property: 'integerItems',
          expectedConstraint: 'isInt',
          invalidArrays: [[1, 2.5], ['3'], [true]],
        },
        {
          property: 'numberItems',
          expectedConstraint: 'isNumber',
          invalidArrays: [[1.5, '2.5'], [false], [{ value: 1 }]],
        },
        {
          property: 'booleanItems',
          expectedConstraint: 'isBoolean',
          invalidArrays: [[true, 'false'], [1], [0]],
        },
        {
          property: 'inlineEnumItems',
          expectedConstraint: 'isEnum',
          invalidArrays: [['TAG_A', 'TAG_UNKNOWN'], ['tag_a'], [123]],
        },
        {
          property: 'refEnumItems',
          expectedConstraint: 'isEnum',
          invalidArrays: [['ACTIVE', 'DELETED'], ['active'], [1]],
        },
      ];

      for (const { property, expectedConstraint, invalidArrays } of invalidElementCases) {
        for (const invalidArray of invalidArrays) {
          const invalidInstance = plainToInstance(ArrayCollectionModel, {
            ...validArrayCollectionPayload(),
            [property]: invalidArray,
          });
          const errors = await validate(invalidInstance);
          const propError = findPropertyError(errors, property);
          expect(
            propError,
            `[${mode}] Expected ValidationError on array property "${property}" for invalid elements ${JSON.stringify(invalidArray)}`,
          ).toBeDefined();
          expect(propError?.constraints).toHaveProperty(expectedConstraint);
        }
      }
    }
  });

  it('1.11: decorates date/date-time and Nested Model Reference array properties with @IsArray, @Type, and element-level @IsDate or @ValidateNested/@IsObject so every element transforms and validates', async () => {
    const arraySource = stripComments(
      generated.readModelFile(findModelFileName(generated, 'ArrayCollectionModel')),
    );

    expect(arraySource).toMatch(/\bdateItems\s*[!?]?\s*:\s*Array<Date>/);
    expect(arraySource).toMatch(/\bdateTimeItems\s*[!?]?\s*:\s*Array<Date>/);
    expect(arraySource).toMatch(/\bnestedModelItems\s*[!?]?\s*:\s*Array<OrderItem>/);

    expect(arraySource.match(/@Type\s*\(\s*\(\)\s*=>\s*Date\s*\)/g)?.length ?? 0).toBe(2);
    expect(
      arraySource.match(/@IsDate\s*\(\s*\{\s*each\s*:\s*true\s*\}\s*\)/g)?.length ?? 0,
    ).toBe(2);
    expect(arraySource).toMatch(/@ValidateNested\s*\(\s*\{\s*each\s*:\s*true\s*\}\s*\)/);
    expect(arraySource).toMatch(/@IsObject\s*\(\s*\{\s*each\s*:\s*true\s*\}\s*\)/);
    expect(arraySource).toMatch(/@Type\s*\(\s*\(\)\s*=>\s*OrderItem\s*\)/);

    const ArrayCollectionModel = getModelConstructor(generated, 'ArrayCollectionModel');
    const OrderItem = getModelConstructor(generated, 'OrderItem');

    const validInstance = plainToInstance(ArrayCollectionModel, validArrayCollectionPayload());
    expect(validInstance).toBeInstanceOf(ArrayCollectionModel);

    const dateItems = validInstance.dateItems as unknown[];
    expect(Array.isArray(dateItems)).toBe(true);
    expect(dateItems).toHaveLength(2);
    for (const item of dateItems) {
      expect(item).toBeInstanceOf(Date);
    }
    expect((dateItems[0] as Date).toISOString().startsWith('2024-05-15')).toBe(true);
    expect((dateItems[1] as Date).toISOString().startsWith('2025-01-20')).toBe(true);

    const dateTimeItems = validInstance.dateTimeItems as unknown[];
    expect(Array.isArray(dateTimeItems)).toBe(true);
    expect(dateTimeItems).toHaveLength(2);
    for (const item of dateTimeItems) {
      expect(item).toBeInstanceOf(Date);
    }
    expect((dateTimeItems[0] as Date).toISOString()).toBe('2024-05-15T10:30:00.000Z');
    expect((dateTimeItems[1] as Date).toISOString()).toBe('2025-01-20T18:45:00.000Z');

    const nestedModelItems = validInstance.nestedModelItems as unknown[];
    expect(Array.isArray(nestedModelItems)).toBe(true);
    expect(nestedModelItems).toHaveLength(2);
    for (const item of nestedModelItems) {
      expect(item).toBeInstanceOf(OrderItem);
    }
    expect((nestedModelItems[0] as Record<string, unknown>).sku).toBe('SKU-100');
    expect((nestedModelItems[1] as Record<string, unknown>).sku).toBe('SKU-200');

    expect(await validate(validInstance)).toEqual([]);

    // Empty arrays are valid
    const emptyInstance = plainToInstance(ArrayCollectionModel, {
      ...validArrayCollectionPayload(),
      dateItems: [],
      dateTimeItems: [],
      nestedModelItems: [],
    });
    expect(await validate(emptyInstance)).toEqual([]);

    // Non-array values fail isArray for dateItems, dateTimeItems, and nestedModelItems
    for (const prop of ['dateItems', 'dateTimeItems', 'nestedModelItems'] as const) {
      for (const nonArrayValue of [
        '2024-05-15',
        42,
        true,
        { sku: 'SKU-100', quantity: 1, unitPrice: 10 },
      ]) {
        const invalidInstance = plainToInstance(ArrayCollectionModel, {
          ...validArrayCollectionPayload(),
          [prop]: nonArrayValue,
        });
        const errors = await validate(invalidInstance);
        const propError = findPropertyError(errors, prop);
        expect(
          propError,
          `Expected ValidationError on array property "${prop}" for non-array value ${JSON.stringify(nonArrayValue)}`,
        ).toBeDefined();
        expect(propError?.constraints).toHaveProperty('isArray');
      }
    }

    // Arrays with invalid date strings fail isDate
    for (const prop of ['dateItems', 'dateTimeItems'] as const) {
      for (const invalidDates of [
        ['2024-05-15', 'not-a-date'],
        [''],
        ['2024-13-45T99:00:00Z'],
        [{ date: '2024-05-15' }],
      ]) {
        const invalidInstance = plainToInstance(ArrayCollectionModel, {
          ...validArrayCollectionPayload(),
          [prop]: invalidDates,
        });
        const errors = await validate(invalidInstance);
        const propError = findPropertyError(errors, prop);
        expect(
          propError,
          `Expected ValidationError on date array property "${prop}" for value ${JSON.stringify(invalidDates)}`,
        ).toBeDefined();
        expect(propError?.constraints).toHaveProperty('isDate');
      }
    }

    // Arrays with non-object elements (primitive or nested array) fail isObject
    for (const nonObjectArray of [
      ['not-an-object'],
      [42],
      [true],
      [[]],
      [{ sku: 'SKU-100', quantity: 2, unitPrice: 19.95 }, 'not-an-object'],
      [{ sku: 'SKU-100', quantity: 2, unitPrice: 19.95 }, []],
    ]) {
      const invalidInstance = plainToInstance(ArrayCollectionModel, {
        ...validArrayCollectionPayload(),
        nestedModelItems: nonObjectArray,
      });
      const errors = await validate(invalidInstance);
      const propError = findPropertyError(errors, 'nestedModelItems');
      expect(
        propError,
        `Expected ValidationError on nestedModelItems for non-object element in ${JSON.stringify(nonObjectArray)}`,
      ).toBeDefined();
      expect(propError?.constraints).toHaveProperty('isObject');
    }

    // Arrays with an invalid nested OrderItem fail nested validation with children targeting invalid properties
    const invalidNestedInstance = plainToInstance(ArrayCollectionModel, {
      ...validArrayCollectionPayload(),
      nestedModelItems: [
        {
          sku: 'SKU-100',
          quantity: 2,
          unitPrice: 19.95,
        },
        {
          sku: 123,
          quantity: 2.5,
          unitPrice: 'free',
        },
      ],
    });
    const transformedItems = invalidNestedInstance.nestedModelItems as unknown[];
    expect(transformedItems[0]).toBeInstanceOf(OrderItem);
    expect(transformedItems[1]).toBeInstanceOf(OrderItem);

    const nestedErrors = await validate(invalidNestedInstance);
    const nestedItemsError = findPropertyError(nestedErrors, 'nestedModelItems');
    expect(nestedItemsError).toBeDefined();
    const secondItemError = findPropertyError(nestedItemsError?.children ?? [], '1');
    expect(secondItemError).toBeDefined();

    const skuError = findPropertyError(secondItemError?.children ?? [], 'sku');
    expect(skuError).toBeDefined();
    expect(skuError?.constraints).toHaveProperty('isString');

    const quantityError = findPropertyError(secondItemError?.children ?? [], 'quantity');
    expect(quantityError).toBeDefined();
    expect(quantityError?.constraints).toHaveProperty('isInt');

    const unitPriceError = findPropertyError(secondItemError?.children ?? [], 'unitPrice');
    expect(unitPriceError).toBeDefined();
    expect(unitPriceError?.constraints).toHaveProperty('isNumber');
  });

  it('1.12: emits Required + Non-Nullable properties as prop!: T; without optional/nullable guards, rejecting undefined and null while accepting valid values', async () => {
    const matrixSource = generated.readModelFile(
      findModelFileName(generated, 'RequiredNullableMatrixModel'),
    );

    for (const { suffix, typePattern } of MATRIX_PROPERTY_SPECS) {
      const prop = `reqNonNull${suffix}`;
      const block = extractPropertyBlock(matrixSource, prop);
      expect(
        block,
        `Expected "${prop}" to be declared as non-optional, non-nullable "${prop}!: T;"`,
      ).toMatch(new RegExp(`\\b${prop}!\\s*:\\s*${typePattern}\\s*;`));
      expect(block, `Expected "${prop}" not to contain "| null"`).not.toContain('| null');
      expect(block, `Expected "${prop}" not to have "?"`).not.toMatch(
        new RegExp(`\\b${prop}\\s*\\?`),
      );

      const decorators = extractDecoratorNames(block);
      expect(decorators, `Expected "${prop}" not to emit @IsOptional`).not.toContain('IsOptional');
      expect(decorators, `Expected "${prop}" not to emit @ValidateIf`).not.toContain('ValidateIf');
    }

    const RequiredNullableMatrixModel = getModelConstructor(
      generated,
      'RequiredNullableMatrixModel',
    );
    const Address = getModelConstructor(generated, 'Address');

    const validInstance = plainToInstance(
      RequiredNullableMatrixModel,
      validRequiredNullableMatrixPayload(),
    );
    expect(validInstance.reqNonNullDate).toBeInstanceOf(Date);
    expect(validInstance.reqNonNullDateTime).toBeInstanceOf(Date);
    expect(validInstance.reqNonNullNested).toBeInstanceOf(Address);
    expect(await validate(validInstance)).toEqual([]);

    for (const {
      suffix,
      invalidNonNullValue,
      expectedInvalidConstraint,
    } of MATRIX_PROPERTY_SPECS) {
      const prop = `reqNonNull${suffix}`;

      const omittedPayload = validRequiredNullableMatrixPayload();
      delete omittedPayload[prop];
      const omittedErrors = await validate(
        plainToInstance(RequiredNullableMatrixModel, omittedPayload),
      );
      expect(
        findPropertyError(omittedErrors, prop),
        `Expected ValidationError targeting "${prop}" when omitted (undefined)`,
      ).toBeDefined();

      const nullErrors = await validate(
        plainToInstance(RequiredNullableMatrixModel, {
          ...validRequiredNullableMatrixPayload(),
          [prop]: null,
        }),
      );
      expect(
        findPropertyError(nullErrors, prop),
        `Expected ValidationError targeting "${prop}" when null`,
      ).toBeDefined();

      const invalidErrors = await validate(
        plainToInstance(RequiredNullableMatrixModel, {
          ...validRequiredNullableMatrixPayload(),
          [prop]: invalidNonNullValue,
        }),
      );
      const invalidError = findPropertyError(invalidErrors, prop);
      expect(
        invalidError,
        `Expected ValidationError targeting "${prop}" for invalid value ${JSON.stringify(invalidNonNullValue)}`,
      ).toBeDefined();
      expect(invalidError?.constraints).toHaveProperty(expectedInvalidConstraint);
    }
  });

  it('1.13: emits Optional + Non-Nullable properties as prop?: T; with @ValidateIf((_, value) => value !== undefined), accepting undefined and valid values while rejecting null', async () => {
    const matrixSource = generated.readModelFile(
      findModelFileName(generated, 'RequiredNullableMatrixModel'),
    );

    for (const { suffix, typePattern } of MATRIX_PROPERTY_SPECS) {
      const prop = `optNonNull${suffix}`;
      const block = extractPropertyBlock(matrixSource, prop);
      expect(
        block,
        `Expected "${prop}" to be declared as optional, non-nullable "${prop}?: T;"`,
      ).toMatch(new RegExp(`\\b${prop}\\?\\s*:\\s*${typePattern}\\s*;`));
      expect(block, `Expected "${prop}" not to contain "| null"`).not.toContain('| null');
      expect(
        block,
        `Expected "${prop}" to emit @ValidateIf((_, value) => value !== undefined)`,
      ).toMatch(
        /@ValidateIf\s*\(\s*\(\s*[^,)]+\s*,\s*([A-Za-z_][A-Za-z0-9_]*)\s*\)\s*=>\s*\1\s*!==\s*undefined\s*\)/,
      );

      const decorators = extractDecoratorNames(block);
      expect(decorators, `Expected "${prop}" never to emit @IsOptional`).not.toContain(
        'IsOptional',
      );
    }

    const RequiredNullableMatrixModel = getModelConstructor(
      generated,
      'RequiredNullableMatrixModel',
    );
    const Address = getModelConstructor(generated, 'Address');

    const omittedPayload = validRequiredNullableMatrixPayload();
    for (const { suffix } of MATRIX_PROPERTY_SPECS) {
      delete omittedPayload[`optNonNull${suffix}`];
    }
    const omittedInstance = plainToInstance(RequiredNullableMatrixModel, omittedPayload);
    expect(await validate(omittedInstance)).toEqual([]);

    const validInstance = plainToInstance(
      RequiredNullableMatrixModel,
      validRequiredNullableMatrixPayload(),
    );
    expect(validInstance.optNonNullDate).toBeInstanceOf(Date);
    expect(validInstance.optNonNullDateTime).toBeInstanceOf(Date);
    expect(validInstance.optNonNullNested).toBeInstanceOf(Address);
    expect(await validate(validInstance)).toEqual([]);

    for (const {
      suffix,
      invalidNonNullValue,
      expectedInvalidConstraint,
    } of MATRIX_PROPERTY_SPECS) {
      const prop = `optNonNull${suffix}`;

      const nullErrors = await validate(
        plainToInstance(RequiredNullableMatrixModel, {
          ...validRequiredNullableMatrixPayload(),
          [prop]: null,
        }),
      );
      expect(
        findPropertyError(nullErrors, prop),
        `Expected ValidationError targeting "${prop}" when null`,
      ).toBeDefined();

      const invalidErrors = await validate(
        plainToInstance(RequiredNullableMatrixModel, {
          ...validRequiredNullableMatrixPayload(),
          [prop]: invalidNonNullValue,
        }),
      );
      const invalidError = findPropertyError(invalidErrors, prop);
      expect(
        invalidError,
        `Expected ValidationError targeting "${prop}" for invalid value ${JSON.stringify(invalidNonNullValue)}`,
      ).toBeDefined();
      expect(invalidError?.constraints).toHaveProperty(expectedInvalidConstraint);
    }
  });

  it('1.14: emits Required + Nullable properties as prop!: T | null; with @ValidateIf((_, value) => value !== null), accepting null and valid values while rejecting undefined', async () => {
    const matrixSource = generated.readModelFile(
      findModelFileName(generated, 'RequiredNullableMatrixModel'),
    );

    for (const { suffix, typePattern } of MATRIX_PROPERTY_SPECS) {
      const prop = `reqNullable${suffix}`;
      const block = extractPropertyBlock(matrixSource, prop);
      expect(
        block,
        `Expected "${prop}" to be declared as non-optional, nullable "${prop}!: T | null;"`,
      ).toMatch(new RegExp(`\\b${prop}!\\s*:\\s*${typePattern}\\s*\\|\\s*null\\s*;`));
      expect(block, `Expected "${prop}" not to have "?"`).not.toMatch(
        new RegExp(`\\b${prop}\\s*\\?`),
      );
      expect(
        block,
        `Expected "${prop}" to emit @ValidateIf((_, value) => value !== null)`,
      ).toMatch(
        /@ValidateIf\s*\(\s*\(\s*[^,)]+\s*,\s*([A-Za-z_][A-Za-z0-9_]*)\s*\)\s*=>\s*\1\s*!==\s*null\s*\)/,
      );

      const decorators = extractDecoratorNames(block);
      expect(decorators, `Expected "${prop}" not to emit @IsOptional`).not.toContain('IsOptional');
    }

    const RequiredNullableMatrixModel = getModelConstructor(
      generated,
      'RequiredNullableMatrixModel',
    );
    const Address = getModelConstructor(generated, 'Address');

    const allNullPayload = validRequiredNullableMatrixPayload();
    for (const { suffix } of MATRIX_PROPERTY_SPECS) {
      allNullPayload[`reqNullable${suffix}`] = null;
    }
    const allNullInstance = plainToInstance(RequiredNullableMatrixModel, allNullPayload);
    expect(allNullInstance.reqNullableDate).toBeNull();
    expect(allNullInstance.reqNullableDate).not.toBeInstanceOf(Date);
    expect(allNullInstance.reqNullableDateTime).toBeNull();
    expect(allNullInstance.reqNullableDateTime).not.toBeInstanceOf(Date);
    expect(allNullInstance.reqNullableNested).toBeNull();
    expect(allNullInstance.reqNullableNested).not.toBeInstanceOf(Address);
    expect(await validate(allNullInstance)).toEqual([]);

    const validInstance = plainToInstance(
      RequiredNullableMatrixModel,
      validRequiredNullableMatrixPayload(),
    );
    expect(validInstance.reqNullableDate).toBeInstanceOf(Date);
    expect(validInstance.reqNullableDateTime).toBeInstanceOf(Date);
    expect(validInstance.reqNullableNested).toBeInstanceOf(Address);
    expect(await validate(validInstance)).toEqual([]);

    for (const {
      suffix,
      invalidNonNullValue,
      expectedInvalidConstraint,
    } of MATRIX_PROPERTY_SPECS) {
      const prop = `reqNullable${suffix}`;

      const omittedPayload = validRequiredNullableMatrixPayload();
      delete omittedPayload[prop];
      const omittedErrors = await validate(
        plainToInstance(RequiredNullableMatrixModel, omittedPayload),
      );
      expect(
        findPropertyError(omittedErrors, prop),
        `Expected ValidationError targeting "${prop}" when omitted (undefined)`,
      ).toBeDefined();

      const invalidErrors = await validate(
        plainToInstance(RequiredNullableMatrixModel, {
          ...validRequiredNullableMatrixPayload(),
          [prop]: invalidNonNullValue,
        }),
      );
      const invalidError = findPropertyError(invalidErrors, prop);
      expect(
        invalidError,
        `Expected ValidationError targeting "${prop}" for invalid value ${JSON.stringify(invalidNonNullValue)}`,
      ).toBeDefined();
      expect(invalidError?.constraints).toHaveProperty(expectedInvalidConstraint);
    }
  });

  it('1.15: emits Optional + Nullable properties as prop?: T | null; with @IsOptional(), accepting undefined, null, and valid values while rejecting invalid non-null values', async () => {
    const matrixSource = generated.readModelFile(
      findModelFileName(generated, 'RequiredNullableMatrixModel'),
    );

    for (const { suffix, typePattern } of MATRIX_PROPERTY_SPECS) {
      const prop = `optNullable${suffix}`;
      const block = extractPropertyBlock(matrixSource, prop);
      expect(
        block,
        `Expected "${prop}" to be declared as optional, nullable "${prop}?: T | null;"`,
      ).toMatch(new RegExp(`\\b${prop}\\?\\s*:\\s*${typePattern}\\s*\\|\\s*null\\s*;`));
      expect(block, `Expected "${prop}" to emit @IsOptional()`).toMatch(/@IsOptional\s*\(\s*\)/);

      const decorators = extractDecoratorNames(block);
      expect(decorators, `Expected "${prop}" not to emit @ValidateIf`).not.toContain('ValidateIf');
    }

    const RequiredNullableMatrixModel = getModelConstructor(
      generated,
      'RequiredNullableMatrixModel',
    );
    const Address = getModelConstructor(generated, 'Address');

    const omittedPayload = validRequiredNullableMatrixPayload();
    for (const { suffix } of MATRIX_PROPERTY_SPECS) {
      delete omittedPayload[`optNullable${suffix}`];
    }
    const omittedInstance = plainToInstance(RequiredNullableMatrixModel, omittedPayload);
    expect(await validate(omittedInstance)).toEqual([]);

    const allNullPayload = validRequiredNullableMatrixPayload();
    for (const { suffix } of MATRIX_PROPERTY_SPECS) {
      allNullPayload[`optNullable${suffix}`] = null;
    }
    const allNullInstance = plainToInstance(RequiredNullableMatrixModel, allNullPayload);
    expect(allNullInstance.optNullableDate).toBeNull();
    expect(allNullInstance.optNullableDate).not.toBeInstanceOf(Date);
    expect(allNullInstance.optNullableDateTime).toBeNull();
    expect(allNullInstance.optNullableDateTime).not.toBeInstanceOf(Date);
    expect(allNullInstance.optNullableNested).toBeNull();
    expect(allNullInstance.optNullableNested).not.toBeInstanceOf(Address);
    expect(await validate(allNullInstance)).toEqual([]);

    const validInstance = plainToInstance(
      RequiredNullableMatrixModel,
      validRequiredNullableMatrixPayload(),
    );
    expect(validInstance.optNullableDate).toBeInstanceOf(Date);
    expect(validInstance.optNullableDateTime).toBeInstanceOf(Date);
    expect(validInstance.optNullableNested).toBeInstanceOf(Address);
    expect(await validate(validInstance)).toEqual([]);

    for (const {
      suffix,
      invalidNonNullValue,
      expectedInvalidConstraint,
    } of MATRIX_PROPERTY_SPECS) {
      const prop = `optNullable${suffix}`;

      const invalidErrors = await validate(
        plainToInstance(RequiredNullableMatrixModel, {
          ...validRequiredNullableMatrixPayload(),
          [prop]: invalidNonNullValue,
        }),
      );
      const invalidError = findPropertyError(invalidErrors, prop);
      expect(
        invalidError,
        `Expected ValidationError targeting "${prop}" for invalid value ${JSON.stringify(invalidNonNullValue)}`,
      ).toBeDefined();
      expect(invalidError?.constraints).toHaveProperty(expectedInvalidConstraint);
    }
  });

  it('1.16: fails validation with non-empty ValidationError[] targeting exact invalid scalar, array element, and nested model properties and children', async () => {
    const ScalarPrimitivesModel = getModelConstructor(generated, 'ScalarPrimitivesModel');
    const ArrayCollectionModel = getModelConstructor(generated, 'ArrayCollectionModel');
    const NestedReferenceModel = getModelConstructor(generated, 'NestedReferenceModel');
    const RequiredNullableMatrixModel = getModelConstructor(
      generated,
      'RequiredNullableMatrixModel',
    );

    // 1. Invalid scalar values on ScalarPrimitivesModel
    const scalarErrors = await validate(
      plainToInstance(ScalarPrimitivesModel, {
        ...validScalarPrimitivesPayload(),
        plainString: 999,
        plainInteger: 3.14,
        isActive: 'yes',
      }),
    );
    expect(scalarErrors).toHaveLength(3);
    expect(scalarErrors.map((err) => err.property).sort()).toEqual([
      'isActive',
      'plainInteger',
      'plainString',
    ]);
    expect(findPropertyError(scalarErrors, 'plainString')?.constraints).toHaveProperty('isString');
    expect(findPropertyError(scalarErrors, 'plainInteger')?.constraints).toHaveProperty('isInt');
    expect(findPropertyError(scalarErrors, 'isActive')?.constraints).toHaveProperty('isBoolean');

    // 2. Invalid primitive, date, and nested array elements on ArrayCollectionModel
    const primitiveArrayErrors = await validate(
      plainToInstance(ArrayCollectionModel, {
        ...validArrayCollectionPayload(),
        integerItems: [1, 2.5, 3],
      }),
    );
    expect(primitiveArrayErrors).toHaveLength(1);
    const integerItemsError = findPropertyError(primitiveArrayErrors, 'integerItems');
    expect(integerItemsError).toBeDefined();
    expect(integerItemsError?.constraints).toHaveProperty('isInt');

    const dateArrayErrors = await validate(
      plainToInstance(ArrayCollectionModel, {
        ...validArrayCollectionPayload(),
        dateItems: ['2024-05-15', 'not-a-date'],
      }),
    );
    expect(dateArrayErrors).toHaveLength(1);
    const dateItemsError = findPropertyError(dateArrayErrors, 'dateItems');
    expect(dateItemsError).toBeDefined();
    expect(dateItemsError?.constraints).toHaveProperty('isDate');

    const nestedArrayErrors = await validate(
      plainToInstance(ArrayCollectionModel, {
        ...validArrayCollectionPayload(),
        nestedModelItems: [
          { sku: 'SKU-100', quantity: 2, unitPrice: 19.95 },
          { sku: 42, quantity: 1.5, unitPrice: 'bad' },
        ],
      }),
    );
    expect(nestedArrayErrors).toHaveLength(1);
    const nestedArrayError = findPropertyError(nestedArrayErrors, 'nestedModelItems');
    expect(nestedArrayError).toBeDefined();
    const elementOneError = findPropertyError(nestedArrayError?.children ?? [], '1');
    expect(elementOneError).toBeDefined();
    expect(findPropertyError(elementOneError?.children ?? [], 'sku')?.constraints).toHaveProperty(
      'isString',
    );
    expect(
      findPropertyError(elementOneError?.children ?? [], 'quantity')?.constraints,
    ).toHaveProperty('isInt');
    expect(
      findPropertyError(elementOneError?.children ?? [], 'unitPrice')?.constraints,
    ).toHaveProperty('isNumber');

    // 3. Invalid nested model properties on NestedReferenceModel
    const nestedRefErrors = await validate(
      plainToInstance(NestedReferenceModel, {
        ...validNestedReferencePayload(),
        shippingAddress: {
          street: '123 Main St',
          city: 'Amsterdam',
          postalCode: 1011,
        },
        primaryItem: {
          sku: 'SKU-100',
          quantity: 'three',
          unitPrice: 49.95,
        },
      }),
    );
    expect(nestedRefErrors).toHaveLength(2);
    const shippingError = findPropertyError(nestedRefErrors, 'shippingAddress');
    expect(shippingError).toBeDefined();
    expect(
      findPropertyError(shippingError?.children ?? [], 'postalCode')?.constraints,
    ).toHaveProperty('isString');
    const primaryItemError = findPropertyError(nestedRefErrors, 'primaryItem');
    expect(primaryItemError).toBeDefined();
    expect(
      findPropertyError(primaryItemError?.children ?? [], 'quantity')?.constraints,
    ).toHaveProperty('isInt');

    // 4. Invalid nested model properties on RequiredNullableMatrixModel
    const matrixNestedErrors = await validate(
      plainToInstance(RequiredNullableMatrixModel, {
        ...validRequiredNullableMatrixPayload(),
        reqNonNullNested: {
          street: 100,
          city: 'Amsterdam',
          postalCode: '1011AB',
        },
        optNullableNested: {
          street: '101 Harbor Blvd',
          city: false,
          postalCode: '2011AA',
        },
      }),
    );
    expect(matrixNestedErrors).toHaveLength(2);
    const reqNestedError = findPropertyError(matrixNestedErrors, 'reqNonNullNested');
    expect(reqNestedError).toBeDefined();
    expect(findPropertyError(reqNestedError?.children ?? [], 'street')?.constraints).toHaveProperty(
      'isString',
    );
    const optNullableNestedError = findPropertyError(matrixNestedErrors, 'optNullableNested');
    expect(optNullableNestedError).toBeDefined();
    expect(
      findPropertyError(optNullableNestedError?.children ?? [], 'city')?.constraints,
    ).toHaveProperty('isString');
  });
});
