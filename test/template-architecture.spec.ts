import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type GeneratedModelsContext,
  generateAndCompileModels,
} from './support/model-generator.harness';

const WORKSPACE_ROOT = process.cwd();
const TEMPLATES_DIR = path.join(WORKSPACE_ROOT, 'templates');
const TEST_DIR = path.join(WORKSPACE_ROOT, 'test');

const AUTHORIZED_TEMPLATE_FILES = [
  'model.mustache',
  'modelGeneric.mustache',
  'modelGenericEnums.mustache',
  'modelGenericEnumsPre.mustache',
  'modelPropertyDecorators.mustache',
  'modelPropertyType.mustache',
].sort();

const ALLOWED_CLASS_VALIDATOR_SYMBOLS = new Set([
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

const ALLOWED_CLASS_TRANSFORMER_SYMBOLS = new Set(['Type']);

const ALLOWED_DECORATORS = new Set([
  ...ALLOWED_CLASS_VALIDATOR_SYMBOLS,
  ...ALLOWED_CLASS_TRANSFORMER_SYMBOLS,
]);

const FORBIDDEN_DECORATOR_IDENTIFIERS = [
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

interface DirectoryWalkResult {
  files: string[];
  directories: string[];
}

function walkDirectory(rootDir: string, currentDir: string = rootDir): DirectoryWalkResult {
  const files: string[] = [];
  const directories: string[] = [];

  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = path.join(currentDir, entry.name);
    const relativePath = path.relative(rootDir, fullPath).split(path.sep).join('/');

    if (entry.isDirectory()) {
      directories.push(relativePath);
      const nested = walkDirectory(rootDir, fullPath);
      files.push(...nested.files);
      directories.push(...nested.directories);
    } else {
      files.push(relativePath);
    }
  }

  return {
    files: files.sort(),
    directories: directories.sort(),
  };
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function assertDecoratorAllowList(sourceLabel: string, rawContent: string): void {
  expect(
    rawContent.includes('@nestjs/swagger'),
    `${sourceLabel} must not reference @nestjs/swagger`,
  ).toBe(false);

  const stripped = stripComments(rawContent);

  const decoratorCallMatches = stripped.matchAll(/@([A-Za-z_][A-Za-z0-9_]*)\s*\(/g);
  for (const match of decoratorCallMatches) {
    const decoratorName = match[1];
    if (decoratorName) {
      expect(
        ALLOWED_DECORATORS.has(decoratorName),
        `${sourceLabel} emitted non-allow-listed decorator @${decoratorName}()`,
      ).toBe(true);
    }
  }

  const anyDecoratorMatches = stripped.matchAll(/@([A-Za-z_][A-Za-z0-9_]*)/g);
  for (const match of anyDecoratorMatches) {
    const decoratorName = match[1];
    if (decoratorName) {
      expect(
        ALLOWED_DECORATORS.has(decoratorName),
        `${sourceLabel} referenced non-allow-listed decorator @${decoratorName}`,
      ).toBe(true);
    }
  }

  const forbiddenIdentifierRegex = new RegExp(
    `\\b(${FORBIDDEN_DECORATOR_IDENTIFIERS.join('|')})\\b`,
  );
  const forbiddenMatch = stripped.match(forbiddenIdentifierRegex);
  expect(
    forbiddenMatch,
    `${sourceLabel} must not contain value-constraint or swagger identifier: ${forbiddenMatch?.[0] ?? ''}`,
  ).toBeNull();

  const packageImportRegex =
    /import\s+([^;]+?)\s+from\s+['"](class-validator|class-transformer)['"]/g;
  for (const match of stripped.matchAll(packageImportRegex)) {
    const importClause = match[1]?.trim() ?? '';
    const packageName = match[2];
    const allowedSet =
      packageName === 'class-validator'
        ? ALLOWED_CLASS_VALIDATOR_SYMBOLS
        : ALLOWED_CLASS_TRANSFORMER_SYMBOLS;

    const namedBlockMatch = importClause.match(/^\{([\s\S]*)\}$/);
    expect(
      namedBlockMatch,
      `${sourceLabel} must use named imports from '${packageName}', found: ${importClause}`,
    ).not.toBeNull();

    const specifiers = (namedBlockMatch?.[1] ?? '')
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part.length > 0);

    for (const specifier of specifiers) {
      const normalized = specifier.replace(/^type\s+/, '').split(/\s+as\s+/)[0]?.trim() ?? '';
      expect(
        allowedSet.has(normalized),
        `${sourceLabel} imported non-allow-listed symbol '${normalized}' from '${packageName}'`,
      ).toBe(true);
    }
  }
}

function assertStrictCompilationAndClassModels(
  modeLabel: string,
  context: GeneratedModelsContext,
): void {
  expect(context.generation.succeeded, `${modeLabel} generation failed`).toBe(true);
  expect(context.generation.exitCode, `${modeLabel} generation exitCode`).toBe(0);
  expect(context.compilation.succeeded, `${modeLabel} tsc failed: ${context.compilation.output}`).toBe(
    true,
  );
  expect(context.compilation.exitCode, `${modeLabel} tsc exitCode`).toBe(0);
  expect(context.compilation.output.trim(), `${modeLabel} tsc diagnostics`).toBe('');

  const tsconfigPath = path.join(context.tempDir, 'tsconfig.models.json');
  const tsconfig = JSON.parse(fs.readFileSync(tsconfigPath, 'utf8')) as {
    compilerOptions: Record<string, unknown>;
  };
  expect(tsconfig.compilerOptions.strict).toBe(true);
  expect(tsconfig.compilerOptions.strictNullChecks).toBe(true);
  expect(tsconfig.compilerOptions.experimentalDecorators).toBe(true);
  expect(tsconfig.compilerOptions.emitDecoratorMetadata).toBe(true);

  const modelFiles = context.readAllModelFiles();
  let classFileCount = 0;

  for (const [fileName, content] of Object.entries(modelFiles)) {
    const stripped = stripComments(content);

    expect(
      /\bexport\s+interface\b/.test(stripped),
      `${modeLabel} (${fileName}) must never emit 'export interface'`,
    ).toBe(false);

    if (fileName === 'models.ts' || fileName === 'index.ts') {
      continue;
    }

    const isStandaloneEnum =
      !(/\bexport\s+class\b/.test(stripped)) &&
      (/\bexport\s+enum\b/.test(stripped) ||
        (/\bexport\s+const\b/.test(stripped) && /\bexport\s+type\b/.test(stripped)));

    if (isStandaloneEnum) {
      continue;
    }

    expect(
      /\bexport\s+class\s+[A-Za-z_][A-Za-z0-9_]*/.test(stripped),
      `${modeLabel} (${fileName}) must emit 'export class' for object schemas`,
    ).toBe(true);
    classFileCount += 1;
  }

  expect(classFileCount, `${modeLabel} must generate at least one class model`).toBeGreaterThan(0);
}

describe('Template & Output Architecture Gates', () => {
  let defaultContext: GeneratedModelsContext | undefined;
  let stringEnumsContext: GeneratedModelsContext | undefined;

  beforeAll(() => {
    try {
      defaultContext = generateAndCompileModels({ stringEnums: false });
      stringEnumsContext = generateAndCompileModels({ stringEnums: true });
    } catch (error) {
      defaultContext?.cleanup();
      stringEnumsContext?.cleanup();
      throw error;
    }
  }, 120_000);

  afterAll(() => {
    defaultContext?.cleanup();
    stringEnumsContext?.cleanup();
  });

  it('Gate 1: enforces minimal template override surface under templates/', () => {
    const walk = walkDirectory(TEMPLATES_DIR);

    expect(walk.directories).toEqual([]);
    expect(walk.files).toEqual(AUTHORIZED_TEMPLATE_FILES);
  });

  it('Gate 2 (1.2): enforces Type-Level Decorator allow-list across templates and generated models', () => {
    for (const templateFile of AUTHORIZED_TEMPLATE_FILES) {
      const content = fs.readFileSync(path.join(TEMPLATES_DIR, templateFile), 'utf8');
      assertDecoratorAllowList(`templates/${templateFile}`, content);
    }

    expect(defaultContext).toBeDefined();
    expect(stringEnumsContext).toBeDefined();

    for (const [fileName, content] of Object.entries(defaultContext!.readAllModelFiles())) {
      assertDecoratorAllowList(`generated(stringEnums=false)/${fileName}`, content);
    }

    for (const [fileName, content] of Object.entries(stringEnumsContext!.readAllModelFiles())) {
      assertDecoratorAllowList(`generated(stringEnums=true)/${fileName}`, content);
    }
  });

  it('Gate 3 (1.1): enforces strict tsc compilation with zero diagnostics and export class output in both enum modes', () => {
    expect(defaultContext).toBeDefined();
    expect(stringEnumsContext).toBeDefined();

    assertStrictCompilationAndClassModels('stringEnums=false', defaultContext!);
    assertStrictCompilationAndClassModels('stringEnums=true', stringEnumsContext!);
  });

  it('Gate 4 (testing.md): enforces zero mocking framework calls and zero fixed-sleep delays across test/', () => {
    const walk = walkDirectory(TEST_DIR);
    const tsTestFiles = walk.files.filter((filePath) => filePath.endsWith('.ts'));

    expect(tsTestFiles).toContain('model-generation.spec.ts');
    expect(tsTestFiles).toContain('template-architecture.spec.ts');
    expect(tsTestFiles).toContain('support/model-generator.harness.ts');

    const forbiddenPatterns: Array<{ label: string; regex: RegExp }> = [
      { label: 'vi mock call', regex: new RegExp(`\\b${['vi', 'mock'].join('\\.')}\\s*\\(`) },
      { label: 'vi spy call', regex: new RegExp(`\\b${['vi', 'spyOn'].join('\\.')}\\s*\\(`) },
      { label: 'vi fn call', regex: new RegExp(`\\b${['vi', 'fn'].join('\\.')}\\s*\\(`) },
      { label: 'jest mock call', regex: new RegExp(`\\b${['jest', 'mock'].join('\\.')}\\s*\\(`) },
      { label: 'jest spy call', regex: new RegExp(`\\b${['jest', 'spyOn'].join('\\.')}\\s*\\(`) },
      { label: `${'si' + 'non'} usage`, regex: new RegExp(`\\b${'si' + 'non'}\\b`) },
      { label: 'fixed timer timeout', regex: new RegExp(`\\b${'set' + 'Timeout'}\\s*\\(`) },
      { label: 'fixed timer interval', regex: new RegExp(`\\b${'set' + 'Interval'}\\s*\\(`) },
      { label: 'Atomics wait', regex: new RegExp(`\\b${['Atomics', 'wait'].join('\\.')}\\s*\\(`) },
    ];

    for (const relativeFilePath of tsTestFiles) {
      const content = fs.readFileSync(path.join(TEST_DIR, relativeFilePath), 'utf8');
      for (const { label, regex } of forbiddenPatterns) {
        expect(
          regex.test(content),
          `test/${relativeFilePath} violates testing.md (${label})`,
        ).toBe(false);
      }
    }
  });
});
