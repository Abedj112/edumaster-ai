/**
 * مخططات JSON الصارمة لمخرجات النماذج (Structured Outputs).
 * تُبنى بصيغة محايدة ثم تُحوَّل إلى `responseSchema` الخاص بـ Gemini (أنواع بحروف كبيرة).
 * تُستخدم في التقييم، استخراج المفاهيم، توليد الأسئلة، حوار مرشد، والخطط العلاجية.
 */

export type SchemaType = "string" | "number" | "integer" | "boolean" | "array" | "object";

export interface JsonSchema {
  type: SchemaType;
  description?: string;
  enum?: readonly string[];
  items?: JsonSchema;
  properties?: Record<string, JsonSchema>;
  required?: readonly string[];
  nullable?: boolean;
  minItems?: number;
  maxItems?: number;
}

export const S = {
  str(description?: string): JsonSchema {
    return { type: "string", ...(description ? { description } : {}) };
  },
  nullableStr(description?: string): JsonSchema {
    return { type: "string", nullable: true, ...(description ? { description } : {}) };
  },
  num(description?: string): JsonSchema {
    return { type: "number", ...(description ? { description } : {}) };
  },
  int(description?: string): JsonSchema {
    return { type: "integer", ...(description ? { description } : {}) };
  },
  bool(description?: string): JsonSchema {
    return { type: "boolean", ...(description ? { description } : {}) };
  },
  oneOf(values: readonly string[], description?: string): JsonSchema {
    return { type: "string", enum: values, ...(description ? { description } : {}) };
  },
  arr(items: JsonSchema, options: { description?: string; minItems?: number; maxItems?: number } = {}): JsonSchema {
    return { type: "array", items, ...options };
  },
  obj(properties: Record<string, JsonSchema>, required?: readonly string[], description?: string): JsonSchema {
    return {
      type: "object",
      properties,
      required: required ?? Object.keys(properties),
      ...(description ? { description } : {}),
    };
  },
};

export interface GeminiSchema {
  type: "STRING" | "NUMBER" | "INTEGER" | "BOOLEAN" | "ARRAY" | "OBJECT";
  description?: string;
  enum?: string[];
  items?: GeminiSchema;
  properties?: Record<string, GeminiSchema>;
  required?: string[];
  nullable?: boolean;
  minItems?: number;
  maxItems?: number;
  propertyOrdering?: string[];
}

const TYPE_MAP: Record<SchemaType, GeminiSchema["type"]> = {
  string: "STRING",
  number: "NUMBER",
  integer: "INTEGER",
  boolean: "BOOLEAN",
  array: "ARRAY",
  object: "OBJECT",
};

/** يحوّل المخطط المحايد إلى responseSchema (OpenAPI 3.0 subset) الذي تقبله Gemini REST. */
export function toGeminiSchema(schema: JsonSchema): GeminiSchema {
  const out: GeminiSchema = { type: TYPE_MAP[schema.type] };
  if (schema.description) out.description = schema.description;
  if (schema.enum) out.enum = [...schema.enum];
  if (schema.nullable) out.nullable = true;
  if (schema.minItems !== undefined) out.minItems = schema.minItems;
  if (schema.maxItems !== undefined) out.maxItems = schema.maxItems;
  if (schema.items) out.items = toGeminiSchema(schema.items);
  if (schema.properties) {
    out.properties = Object.fromEntries(Object.entries(schema.properties).map(([key, value]) => [key, toGeminiSchema(value)]));
    out.propertyOrdering = Object.keys(schema.properties);
    if (schema.required && schema.required.length > 0) out.required = [...schema.required];
  }
  return out;
}

/* ═════════════ المخططات المستخدمة في النظام ═════════════ */

const BLOOM = ["remember", "understand", "apply", "analyze", "evaluate", "create"] as const;
const DIFFICULTY = ["easy", "medium", "hard"] as const;
const KINDS = ["conceptual", "linking", "applied", "analytical"] as const;

export const PING_SCHEMA: JsonSchema = S.obj({ ok: S.bool("true دائماً") });

export const EVALUATION_SCHEMA: JsonSchema = S.obj({
  points: S.arr(
    S.obj({
      keyPointId: S.str("معرّف النقطة الرئيسة كما ورد في الطلب"),
      status: S.oneOf(["matched", "partial", "missing"]),
      evidence: S.str("جملة من كلام الطالب أو نص فارغ"),
    }),
  ),
  rubric: S.obj(
    {
      accuracy: S.int("الدقة المفاهيمية 0-100"),
      prerequisiteLinking: S.int("الربط بالمتطلبات السابقة 0-100 (0 إن لم يرد ذكرها)"),
      application: S.int("التمثيل التطبيقي: جودة المثال العملي 0-100"),
      causal: S.int("التعليل السببي: لماذا وكيف 0-100"),
    },
    ["accuracy", "prerequisiteLinking", "application", "causal"],
  ),
  hasExample: S.bool(),
  hasReasoning: S.bool(),
  comprehension: S.int("مدى استيعاب التلميذ مرشد 0-100"),
  feedback: S.str("ملاحظة تربوية موجزة بالعربية تسمّي ما غاب"),
  nextProbe: S.str("سؤال استقصائي تالٍ من التلميذ مرشد"),
});

export const EXTRACTION_SCHEMA: JsonSchema = S.obj({
  concepts: S.arr(
    S.obj({
      title: S.str(),
      page: S.int(),
      bloomLevel: S.oneOf(BLOOM),
      difficulty: S.oneOf(DIFFICULTY),
      cloCodes: S.arr(S.str()),
      prerequisiteTitles: S.arr(S.str()),
      studentQuestion: S.str(),
      simpleExplanation: S.str(),
      example: S.str(),
      keyPoints: S.arr(
        S.obj({
          label: S.str(),
          text: S.str(),
          keywords: S.arr(S.str()),
          page: S.int(),
          probe: S.str(),
        }),
      ),
      checkQuestion: S.obj({
        prompt: S.str(),
        options: S.arr(S.str()),
        answerIndex: S.int(),
      }),
    }),
  ),
});

export const QUESTIONS_SCHEMA: JsonSchema = S.obj({
  questions: S.arr(
    S.obj({
      kind: S.oneOf(KINDS),
      text: S.str(),
      modelAnswer: S.str(),
      keyPointIds: S.arr(S.str()),
      bloomLevel: S.oneOf(BLOOM),
      difficulty: S.oneOf(DIFFICULTY),
    }),
  ),
});

export const NOUR_REPLY_SCHEMA: JsonSchema = S.obj({
  reply: S.str("رد مرشد القصير بصيغة تلميذ فضولي، ينتهي بسؤال واحد"),
});

export const DIAGNOSIS_REASON_SCHEMA: JsonSchema = S.obj({
  reason: S.str("سبب الفجوة من إجابة الطالب مع الإحالة إلى الصفحات"),
});

const REMEDIAL_STEP_SCHEMA: JsonSchema = S.obj({
  id: S.str("معرّف الخطوة كما ورد في الطلب بلا تغيير"),
  body: S.str(),
  analogy: S.nullableStr(),
  bullets: S.arr(S.str()),
  rows: S.arr(S.obj({ left: S.str(), relation: S.str(), right: S.str() })),
  hints: S.arr(S.str()),
  solution: S.nullableStr(),
});

export const REMEDIAL_PLAN_SCHEMA: JsonSchema = S.obj({
  steps: S.arr(REMEDIAL_STEP_SCHEMA),
});
