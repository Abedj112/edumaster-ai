/**
 * /api/student/session — جلسات «التلميذ الافتراضي مرشد» (حوار متعدد الأدوار).
 *
 *  GET  ?sessionId=&studentId=                 عرض جلسة كاملة (رسائل، مراحل، إتقان حي، تشخيص/خطة إن وُجدا)
 *  GET  ?studentId=&conceptId=                 الجلسة النشطة لهذا المفهوم إن وُجدت (وإلا session: null)
 *  POST { action: "start",  studentId, conceptId }
 *       { action: "answer", studentId, sessionId, text }   يقيّم الشرح دلالياً ثم يردّ مرشد بسؤال استقصائي
 *       { action: "hint",   studentId, sessionId }
 *       { action: "end",    studentId, sessionId }         إنهاء مبكر → تسجيل المرحلة الجارية وتشخيص الفجوة
 *
 * الصلاحيات: الطالب يصل إلى جلساته فقط ويكتب فيها؛ المدرس يقرأ جلسات طلبة شعبه (قراءة فقط)؛
 * ضمان الجودة يقرأ؛ أي محاولة لقراءة/كتابة جلسة طالب آخر ⇒ 403.
 * الشروط: المفهوم داخل النطاق المعتمد، الأسئلة معتمدة ومنشورة فقط، الطالب مسجّل في مساق المفهوم،
 * ولا جلسة جديدة مع وجود خطة علاجية مفتوحة لنفس المفهوم. الحوار والمحاولات والإتقان تُحفظ في القاعدة.
 * ترويسات اختيارية للذكاء: x-ai-provider / x-ai-key / x-ai-model (وإلا المحرك المحلي).
 */

import { studentSessionBody } from "@/lib/schemas";
import { parseBody } from "@/lib/validation";
import { NextResponse, type NextRequest } from "next/server";

import type { AnswerEvaluation } from "@/types/edumaster";
import { resolveStudentTarget } from "@/lib/access";
import { aiOverrideFromRequest } from "@/lib/aiEngine";
import { requireAuth, requireRole } from "@/lib/auth";
import { clientKey, fail, isRecord, json, readJsonBody } from "@/lib/http";
import { ApiError, errorResponse, guardedUpdate } from "@/lib/mutate";
import {
  MAX_ROUNDS,
  applyEnd,
  applyHint,
  applyTurn,
  findConcept,
  findStudent,
  getSession,
  pendingStageTexts,
  prepareTurn,
  startSession,
} from "@/lib/nour";
import { MASTERY_THRESHOLD } from "@/lib/diagnosis";
import { checkRateLimit } from "@/lib/rateLimit";
import { denyDuringLiveQuiz } from "@/lib/quizLock";
import { prepareTurnExtras } from "@/lib/nourAi";
import { evaluateWithRag } from "@/lib/ragEvaluate";
import { getDatabase } from "@/lib/db/storage";
import { awaitSessionWrite } from "@/lib/sessionWrites";
import { buildSessionView } from "@/lib/studentView";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 90;

function elapsedSeconds(lastIso: string | undefined, now: Date): number {
  if (!lastIso) return 30;
  const seconds = (now.getTime() - new Date(lastIso).getTime()) / 1000;
  return Math.min(1800, Math.max(5, Math.round(seconds)));
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const limit = checkRateLimit(`student-session-get:${clientKey(request)}`, 240, 60_000);
  if (!limit.allowed) return fail(429, `طلبات كثيرة، حاول بعد ${limit.retryAfterSeconds} ثانية`);
  const guard = await requireAuth(request);
  if (!guard.ok) return guard.response;
  try {
    const params = request.nextUrl.searchParams;
    const target = resolveStudentTarget(guard, params.get("studentId"), "read");
    if (!target.ok) return target.response;
    /* دور مرشد الأخير يُحفَظ في الخلفية بعد بثّه: لا نقرأ لقطة قديمة قبل انتهاء كتابته. */
    const db = (await awaitSessionWrite(params.get("sessionId"))) ? await getDatabase() : guard.db;
    const student = findStudent(db, target.studentId);

    const sessionId = params.get("sessionId");
    if (sessionId) {
      const session = getSession(db, sessionId, student.id);
      return json({ ok: true, revision: db.meta.revision, view: buildSessionView(db, session) });
    }
    const conceptId = params.get("conceptId");
    if (conceptId) {
      const active = db.sessions.find(
        (item) => item.studentId === student.id && item.conceptId === conceptId && item.outcome === "active",
      );
      return json({ ok: true, revision: db.meta.revision, view: active ? buildSessionView(db, active) : null });
    }
    return fail(400, "أرسل sessionId أو conceptId");
  } catch (error) {
    return errorResponse(error, "تعذّر قراءة الجلسة");
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const limit = checkRateLimit(`student-session:${clientKey(request)}`, 90, 60_000);
  if (!limit.allowed) return fail(429, `طلبات كثيرة، حاول بعد ${limit.retryAfterSeconds} ثانية`);

  const guard = await requireRole(request, ["student"]);
  if (!guard.ok) return guard.response;
  const quizLocked = denyDuringLiveQuiz(guard);
  if (quizLocked) return quizLocked;

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "الجسم يجب أن يكون كائن JSON");
  const gate = parseBody(body.value, studentSessionBody);
  if (!gate.ok) return gate.response;
  const value = body.value;
  const target = resolveStudentTarget(guard, typeof value.studentId === "string" ? value.studentId : null, "write");
  if (!target.ok) return target.response;
  const studentId = target.studentId;
  const now = new Date();

  try {
    await awaitSessionWrite(typeof value.sessionId === "string" ? value.sessionId : undefined);
    switch (value.action) {
      case "start": {
        const { value: started, revision } = await guardedUpdate((draft) => {
          const result = startSession(draft, studentId, value.conceptId, now);
          return { id: result.session.id, resumed: result.resumed };
        }, { recomputeQa: false });
        const db = await getDatabase();
        const session = getSession(db, started.id, studentId);
        return json({ ok: true, revision, resumed: started.resumed, view: buildSessionView(db, session) }, started.resumed ? 200 : 201);
      }

      case "answer": {
        const snapshot = await getDatabase();
        const turn = prepareTurn(snapshot, studentId, value.sessionId, value.text);
        const text = String(value.text);
        const override = aiOverrideFromRequest(request);
        const evaluation: AnswerEvaluation = await evaluateWithRag(snapshot, {
          concept: turn.concept,
          studentTexts: turn.studentTexts,
          kind: turn.stage.kind,
          override,
        });
        const prepared = await prepareTurnExtras(snapshot, turn, evaluation, override);

        const lastAt = turn.session.messages[turn.session.messages.length - 1]?.at;
        const stageWillComplete =
          evaluation.score >= MASTERY_THRESHOLD || turn.stage.rounds + 1 >= MAX_ROUNDS[turn.stage.kind];
        const { value: outcome, revision } = await guardedUpdate(
          (draft) =>
            applyTurn(draft, studentId, turn.session.id, text, evaluation, turn.session.messages.length, elapsedSeconds(lastAt, now), now, prepared.extras),
          { recomputeQa: stageWillComplete },
        );
        const db = await getDatabase();
        const session = getSession(db, turn.session.id, studentId);
        return json({
          ok: true,
          revision,
          evaluation,
          nour: prepared.nour,
          ragWarnings: prepared.warnings,
          stageDone: outcome.stageDone,
          ended: outcome.ended,
          view: buildSessionView(db, session),
        });
      }

      case "hint": {
        const { value: hint, revision } = await guardedUpdate((draft) => applyHint(draft, studentId, String(value.sessionId), now), {
          recomputeQa: false,
        });
        const db = await getDatabase();
        const session = getSession(db, String(value.sessionId), studentId);
        return json({ ok: true, revision, hint, view: buildSessionView(db, session) });
      }

      case "end": {
        const snapshot = await getDatabase();
        const student = findStudent(snapshot, studentId);
        const session = getSession(snapshot, value.sessionId, student.id);
        if (session.outcome !== "active") throw new ApiError("انتهت هذه الجلسة", 409);
        const concept = findConcept(snapshot, session.conceptId);
        const pending = pendingStageTexts(session);
        const evaluation = pending
          ? await evaluateWithRag(snapshot, {
              concept,
              studentTexts: pending.texts,
              kind: pending.stage.kind,
              override: aiOverrideFromRequest(request),
            })
          : null;
        const lastAt = session.messages[session.messages.length - 1]?.at;
        const { value: outcome, revision } = await guardedUpdate(
          (draft) => applyEnd(draft, student.id, session.id, evaluation, elapsedSeconds(lastAt, now), now),
          { recomputeQa: true },
        );
        const db = await getDatabase();
        const view = buildSessionView(db, getSession(db, session.id, student.id));
        return json({ ok: true, revision, ended: outcome.ended, view });
      }

      default:
        return fail(400, "إجراء غير معروف (start|answer|hint|end)");
    }
  } catch (error) {
    return errorResponse(error, "تعذّر تنفيذ إجراء الجلسة");
  }
}
