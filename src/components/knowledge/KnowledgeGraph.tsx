"use client";

import {
  AlertTriangle,
  ArrowLeft,
  BookOpenCheck,
  Bot,
  ChevronLeft,
  GitBranch,
  Lock,
  Maximize2,
  Route,
  Target,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";

import { Button } from "@/components/ui";
import { BLOOM_LABELS, DIFFICULTY_LABELS, MASTERY_LABELS, REMEDIAL_STATUS_LABELS } from "@/lib/labels";
import type { ID } from "@/types/edumaster";
import type { KnowledgeMapView, MapNode, MapTone, RootCausePath } from "@/types/knowledgeMap";

const NODE_W = 196;
const NODE_H = 74;
const GAP_X = 92;
const GAP_Y = 24;
const PAD = 28;
const MIN_ZOOM = 0.6;
const MAX_ZOOM = 1.8;

interface ToneStyle {
  fill: string;
  stroke: string;
  text: string;
  studentLabel: string;
  groupLabel: string;
}

const TONE_STYLE: Record<MapTone, ToneStyle> = {
  mastered: { fill: "#ecfdf5", stroke: "#10b981", text: "#065f46", studentLabel: "متقَن", groupLabel: "إتقان مرتفع" },
  reinforce: { fill: "#fffbeb", stroke: "#f59e0b", text: "#92400e", studentLabel: "يحتاج تعزيزاً", groupLabel: "إتقان متوسط" },
  struggling: { fill: "#fef2f2", stroke: "#ef4444", text: "#991b1b", studentLabel: "متعثر", groupLabel: "إتقان منخفض" },
  unopened: { fill: "#f1f5f9", stroke: "#94a3b8", text: "#475569", studentLabel: "غير مفتوح بعد", groupLabel: "لا بيانات بعد" },
};

const TONES: MapTone[] = ["mastered", "reinforce", "struggling", "unopened"];

const PATH_COLOR = "#dc2626";
const FOCUS_COLOR = "#2563eb";
const BOTTLENECK_COLOR = "#b91c1c";

function toneLabel(tone: MapTone, mode: KnowledgeMapView["mode"]): string {
  return mode === "student" ? TONE_STYLE[tone].studentLabel : TONE_STYLE[tone].groupLabel;
}

/** يقسم العنوان إلى سطرين على الأكثر ليتسع داخل العقدة. */
export function wrapTitle(title: string, maxChars = 21): string[] {
  if (title.length <= maxChars) return [title];
  const words = title.split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current === "" ? word : `${current} ${word}`;
    if (next.length > maxChars && current !== "") {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current !== "") lines.push(current);
  if (lines.length <= 2) return lines;
  const first = lines[0] as string;
  const rest = lines.slice(1).join(" ");
  return [first, rest.length > maxChars ? `${rest.slice(0, maxChars - 1)}…` : rest];
}

function pct(value: number): string {
  return `${Math.round(value)}%`;
}

interface Props {
  view: KnowledgeMapView;
  initialSelectedId?: ID | null;
}

export default function KnowledgeGraph({ view, initialSelectedId = null }: Props) {
  const router = useRouter();
  const isStudent = view.mode === "student";
  const [selectedId, setSelectedId] = useState<ID | null>(view.nodes.some((node) => node.id === initialSelectedId) ? initialSelectedId : null);
  const [zoom, setZoom] = useState(1);
  const [showOverlay, setShowOverlay] = useState(true);
  const panelRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setSelectedId(view.nodes.some((node) => node.id === initialSelectedId) ? initialSelectedId : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.course.id, view.sectionId, initialSelectedId]);

  const nodeById = useMemo(() => new Map(view.nodes.map((node) => [node.id, node])), [view.nodes]);
  const selected = selectedId ? (nodeById.get(selectedId) ?? null) : null;

  /* مواقع العقد: العمود 0 (بلا متطلبات) على اليمين لتُقرأ الخريطة من اليمين إلى اليسار. */
  const geometry = useMemo(() => {
    const perColumn = new Map<number, number>();
    for (const node of view.nodes) perColumn.set(node.col, (perColumn.get(node.col) ?? 0) + 1);
    const innerHeight = view.rows * NODE_H + (view.rows - 1) * GAP_Y;
    const width = view.columns * NODE_W + (view.columns - 1) * GAP_X + PAD * 2;
    const height = innerHeight + PAD * 2 + 26;
    const positions = new Map<ID, { x: number; y: number }>();
    for (const node of view.nodes) {
      const count = perColumn.get(node.col) ?? 1;
      const columnHeight = count * NODE_H + (count - 1) * GAP_Y;
      const offset = (innerHeight - columnHeight) / 2;
      positions.set(node.id, {
        x: PAD + (view.columns - 1 - node.col) * (NODE_W + GAP_X),
        y: PAD + 26 + offset + node.row * (NODE_H + GAP_Y),
      });
    }
    return { width, height, positions };
  }, [view.nodes, view.columns, view.rows]);

  /* المسارات السببية المعروضة: المرتبطة بالعقدة المحددة إن وُجدت، وإلا كلها. */
  const activePaths = useMemo<RootCausePath[]>(() => {
    if (!isStudent || !showOverlay) return [];
    if (selected) {
      const related = view.rootCausePaths.filter((path) => path.nodeIds.includes(selected.id));
      if (related.length > 0) return related;
    }
    return view.rootCausePaths;
  }, [isStudent, showOverlay, selected, view.rootCausePaths]);

  const pathEdgeKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const path of activePaths) {
      for (let index = 0; index < path.nodeIds.length - 1; index++) keys.add(`${path.nodeIds[index]}>${path.nodeIds[index + 1]}`);
    }
    return keys;
  }, [activePaths]);
  const pathNodeIds = useMemo(() => new Set(activePaths.flatMap((path) => path.nodeIds)), [activePaths]);

  const related = useMemo(() => {
    const ids = new Set<ID>();
    if (!selected) return ids;
    ids.add(selected.id);
    for (const item of selected.prerequisites) ids.add(item.id);
    for (const item of selected.dependents) ids.add(item.id);
    for (const id of pathNodeIds) ids.add(id);
    return ids;
  }, [selected, pathNodeIds]);

  const select = useCallback(
    (id: ID | null) => {
      setSelectedId(id);
      if (id && typeof window !== "undefined" && window.innerWidth < 1024) {
        window.setTimeout(() => panelRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 60);
      }
    },
    [],
  );

  const onNodeKey = (event: KeyboardEvent<SVGGElement>, id: ID) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      select(id === selectedId ? null : id);
    } else if (event.key === "Escape") {
      select(null);
    }
  };

  const navigateTo = (courseId: string, sectionId: string | null) => {
    const params = new URLSearchParams({ course: courseId });
    if (sectionId) params.set("section", sectionId);
    router.push(`/knowledge-map?${params.toString()}`);
  };

  /* ترتيب التنقل بلوحة المفاتيح يتبع اتجاه القراءة: من المتطلبات الأساسية (اليمين) إلى اللاحقة. */
  const orderedNodes = useMemo(() => [...view.nodes].sort((a, b) => a.col - b.col || a.row - b.row), [view.nodes]);

  return (
    <div className="space-y-4">
      {/* ───── اختيار المساق والشعبة ───── */}
      <div className="flex flex-wrap items-center gap-3">
        <nav className="flex flex-wrap gap-2" aria-label="المساقات">
          {view.courses.map((course) => (
            <Link
              key={course.id}
              href={`/knowledge-map?course=${course.id}`}
              aria-current={course.id === view.course.id ? "page" : undefined}
              className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${
                course.id === view.course.id ? "bg-brand-600 text-white" : "bg-white text-ink-700 ring-1 ring-ink-200 hover:bg-ink-50"
              }`}
            >
              {course.code}
            </Link>
          ))}
        </nav>
        {!isStudent && view.sections.length > 1 ? (
          <label className="flex items-center gap-2 text-sm text-ink-600">
            <span className="font-semibold">الشعبة:</span>
            <select
              className="rounded-lg border border-ink-200 bg-white px-2 py-1.5 text-sm"
              value={view.sectionId ?? ""}
              onChange={(event) => navigateTo(view.course.id, event.target.value || null)}
              aria-label="تصفية الخريطة بحسب الشعبة"
            >
              <option value="">كل الشعب</option>
              {view.sections.map((section) => (
                <option key={section.id} value={section.id}>
                  {section.code} — {section.teacherName} ({section.students})
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <p className="text-sm font-semibold text-ink-700">{view.course.name}</p>
      </div>

      {/* ───── الملخص والمفتاح ───── */}
      <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="km-summary">
        <span className="chip bg-brand-700 text-white">{view.summary.concepts} مفهوماً</span>
        <span className="chip bg-ink-100 text-ink-700">{view.summary.edges} علاقة متطلب</span>
        <span className={`chip ${view.summary.isAcyclic ? "bg-emerald-700 text-white" : "bg-red-700 text-white"}`}>{view.summary.isAcyclic ? "بلا دورات" : "فيها دورة!"}</span>
        {!isStudent ? <span className="chip bg-ink-100 text-ink-700">{view.summary.studentsInScope} طالباً في النطاق</span> : null}
        {TONES.map((tone) => (
          <span key={tone} className="chip" style={{ backgroundColor: TONE_STYLE[tone].fill, color: TONE_STYLE[tone].text, boxShadow: `inset 0 0 0 1px ${TONE_STYLE[tone].stroke}` }}>
            {toneLabel(tone, view.mode)} · {view.summary.byTone[tone]}
          </span>
        ))}
        {!isStudent ? (
          <span className="chip bg-red-700 text-white" style={{ boxShadow: `inset 0 0 0 2px ${BOTTLENECK_COLOR}` }}>
            عقد اختناق (&gt; {Math.round(view.thresholds.bottleneckRate * 100)}% متعثرون) · {view.summary.bottlenecks}
          </span>
        ) : null}
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_23rem]">
        {/* ───── الخريطة ───── */}
        <section className="card min-w-0 p-3" aria-label={`خريطة مفاهيم ${view.course.name}`}>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <label className="flex cursor-pointer items-center gap-2 text-sm text-ink-700">
              <input type="checkbox" checked={showOverlay} onChange={(event) => setShowOverlay(event.target.checked)} className="h-4 w-4 accent-brand-600" />
              {isStudent ? "إبراز المسار السببي للتعثر" : "إبراز عقد الاختناق"}
            </label>
            <div className="flex items-center gap-1" role="group" aria-label="التحكم بالتكبير">
              <Button small tone="secondary" onClick={() => setZoom((value) => Math.max(MIN_ZOOM, Math.round((value - 0.2) * 10) / 10))} aria-label="تصغير" disabled={zoom <= MIN_ZOOM}>
                <ZoomOut className="h-4 w-4" aria-hidden />
              </Button>
              <span className="ltr w-12 text-center text-xs font-semibold text-ink-600">{Math.round(zoom * 100)}%</span>
              <Button small tone="secondary" onClick={() => setZoom((value) => Math.min(MAX_ZOOM, Math.round((value + 0.2) * 10) / 10))} aria-label="تكبير" disabled={zoom >= MAX_ZOOM}>
                <ZoomIn className="h-4 w-4" aria-hidden />
              </Button>
              <Button small tone="secondary" onClick={() => setZoom(1)} aria-label="ملاءمة العرض">
                <Maximize2 className="h-4 w-4" aria-hidden />
              </Button>
            </div>
          </div>

          <div className="max-h-[70vh] overflow-auto rounded-lg bg-ink-50/60" data-testid="km-canvas">
            <svg
              viewBox={`0 0 ${geometry.width} ${geometry.height}`}
              style={{ width: `${zoom * 100}%`, minWidth: `${Math.round(680 * zoom)}px`, direction: "ltr", display: "block", margin: "0 auto" }}
              role="group"
              aria-label={`خريطة معرفية تفاعلية لمساق ${view.course.name}`}
              onClick={(event) => {
                if (event.target === event.currentTarget) select(null);
              }}
            >
              <defs>
                <marker id="km-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M0 0L10 5L0 10z" fill="#94a3b8" />
                </marker>
                <marker id="km-arrow-focus" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M0 0L10 5L0 10z" fill={FOCUS_COLOR} />
                </marker>
                <marker id="km-arrow-path" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
                  <path d="M0 0L10 5L0 10z" fill={PATH_COLOR} />
                </marker>
              </defs>

              <text x={geometry.width - PAD} y={20} textAnchor="end" fontSize="11" fill="#64748b" style={{ direction: "rtl", unicodeBidi: "plaintext" }}>
                ← من المتطلبات الأساسية (اليمين) إلى المفاهيم اللاحقة (اليسار)
              </text>

              {view.edges.map((edge) => {
                const a = geometry.positions.get(edge.from);
                const b = geometry.positions.get(edge.to);
                if (!a || !b) return null;
                const key = `${edge.from}>${edge.to}`;
                const onPath = pathEdgeKeys.has(key);
                const focused = selected !== null && (edge.from === selected.id || edge.to === selected.id);
                const x1 = a.x;
                const y1 = a.y + NODE_H / 2;
                const x2 = b.x + NODE_W;
                const y2 = b.y + NODE_H / 2;
                const mid = (x1 + x2) / 2;
                const dimmed = selected !== null && !focused && !onPath;
                return (
                  <path
                    key={key}
                    d={`M${x1} ${y1} C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`}
                    fill="none"
                    stroke={onPath ? PATH_COLOR : focused ? FOCUS_COLOR : "#94a3b8"}
                    strokeWidth={onPath ? 3.2 : focused ? 2.4 : 1.5}
                    strokeDasharray={onPath ? "7 4" : undefined}
                    opacity={dimmed ? 0.3 : 1}
                    markerEnd={onPath ? "url(#km-arrow-path)" : focused ? "url(#km-arrow-focus)" : "url(#km-arrow)"}
                    data-edge={key}
                    data-on-path={onPath ? "true" : undefined}
                  />
                );
              })}

              {orderedNodes.map((node) => (
                <GraphNode
                  key={node.id}
                  node={node}
                  mode={view.mode}
                  x={geometry.positions.get(node.id)?.x ?? 0}
                  y={geometry.positions.get(node.id)?.y ?? 0}
                  selected={node.id === selectedId}
                  dimmed={selected !== null && !related.has(node.id)}
                  onPath={pathNodeIds.has(node.id)}
                  showBottleneck={showOverlay}
                  onSelect={() => select(node.id === selectedId ? null : node.id)}
                  onKeyDown={(event) => onNodeKey(event, node.id)}
                />
              ))}
            </svg>
          </div>
          <p className="mt-2 text-xs text-ink-500">انقر على أي عقدة (أو اضغط Enter) لفتح تفاصيلها. الأسهم من المتطلب السابق إلى المفهوم الذي يعتمد عليه.</p>
        </section>

        {/* ───── اللوحة الجانبية ───── */}
        <aside ref={panelRef} className="min-w-0" aria-label="تفاصيل المفهوم" data-testid="km-panel">
          {selected ? (
            <ConceptPanel view={view} node={selected} onSelect={select} onClose={() => select(null)} />
          ) : (
            <PanelPlaceholder view={view} onSelect={select} />
          )}
        </aside>
      </div>
    </div>
  );
}

/* ════════════════════ عقدة ════════════════════ */

function GraphNode(props: {
  node: MapNode;
  mode: KnowledgeMapView["mode"];
  x: number;
  y: number;
  selected: boolean;
  dimmed: boolean;
  onPath: boolean;
  showBottleneck: boolean;
  onSelect: () => void;
  onKeyDown: (event: KeyboardEvent<SVGGElement>) => void;
}) {
  const { node, mode, x, y, selected, dimmed, onPath, showBottleneck } = props;
  const style = TONE_STYLE[node.tone];
  const lines = wrapTitle(node.title);
  const bottleneck = mode === "staff" && node.group?.isBottleneck === true && showBottleneck;
  const severe = node.group?.bottleneckSeverity === "severe";
  const subtitle =
    mode === "student"
      ? node.student?.score !== null && node.student?.score !== undefined
        ? `${toneLabel(node.tone, mode)} • ${pct(node.student.score)}`
        : toneLabel(node.tone, mode)
      : node.group && node.group.assessed > 0
        ? `متوسط ${pct(node.group.average)} • ${pct(node.group.strugglingRate * 100)} متعثرون`
        : "لا بيانات بعد";
  const stroke = bottleneck ? BOTTLENECK_COLOR : onPath ? PATH_COLOR : style.stroke;
  const label =
    mode === "student"
      ? `${node.title}: ${subtitle}${node.inScope ? "" : "، خارج النطاق المعتمد"}`
      : `${node.title}: ${subtitle}${bottleneck ? (severe ? "، اختناق حاد" : "، عقدة اختناق") : ""}`;

  return (
    <g
      transform={`translate(${x} ${y})`}
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-pressed={selected}
      data-testid={`km-node-${node.id}`}
      data-tone={node.tone}
      data-bottleneck={bottleneck ? (severe ? "severe" : "true") : undefined}
      data-on-path={onPath ? "true" : undefined}
      onClick={props.onSelect}
      onKeyDown={props.onKeyDown}
      opacity={dimmed ? 0.42 : 1}
      style={{ cursor: "pointer", outline: "none" }}
    >
      <title>{`${node.title} — ${BLOOM_LABELS[node.bloomLevel]} — ص. ${node.page}`}</title>
      {selected ? <rect x={-5} y={-5} width={NODE_W + 10} height={NODE_H + 10} rx={16} fill="none" stroke={FOCUS_COLOR} strokeWidth={2.5} /> : null}
      {bottleneck ? <rect x={-3} y={-3} width={NODE_W + 6} height={NODE_H + 6} rx={15} fill="none" stroke={BOTTLENECK_COLOR} strokeWidth={severe ? 3 : 1.6} strokeDasharray={severe ? undefined : "5 3"} opacity={0.9} /> : null}
      <rect width={NODE_W} height={NODE_H} rx={12} fill={style.fill} stroke={stroke} strokeWidth={bottleneck || onPath ? 2.6 : 1.6} strokeDasharray={node.inScope ? undefined : "5 4"} />
      {lines.map((line, index) => (
        <text
          key={`${node.id}-${index}`}
          x={NODE_W / 2}
          y={lines.length === 1 ? 29 : 24 + index * 16}
          textAnchor="middle"
          fontSize="13"
          fontWeight="700"
          fill={style.text}
          style={{ direction: "rtl", unicodeBidi: "plaintext" }}
        >
          {line}
        </text>
      ))}
      <text x={NODE_W / 2} y={NODE_H - 14} textAnchor="middle" fontSize="11" fill={style.text} opacity={0.9} style={{ direction: "rtl", unicodeBidi: "plaintext" }}>
        {subtitle}
      </text>
      {/* شريط الإتقان */}
      {(mode === "student" && node.student?.score !== null && node.student?.score !== undefined) || (mode === "staff" && node.group && node.group.assessed > 0) ? (
        <g>
          <rect x={14} y={NODE_H - 8} width={NODE_W - 28} height={3.5} rx={2} fill="#ffffff" opacity={0.8} />
          <rect
            x={14}
            y={NODE_H - 8}
            width={((NODE_W - 28) * Math.min(100, mode === "student" ? (node.student?.score ?? 0) : (node.group?.average ?? 0))) / 100}
            height={3.5}
            rx={2}
            fill={style.stroke}
          />
        </g>
      ) : null}
      {!node.inScope ? (
        <g transform={`translate(${NODE_W - 20} 6)`} aria-hidden>
          <rect width={14} height={14} rx={4} fill="#e2e8f0" />
          <path d="M4.5 6V5a2.5 2.5 0 015 0v1M4 6h6v4.5H4z" fill="none" stroke="#64748b" strokeWidth={1.1} />
        </g>
      ) : null}
      {mode === "student" && node.student?.openPlanId ? (
        <g transform="translate(6 6)" aria-hidden>
          <rect width={16} height={16} rx={5} fill="#fef3c7" stroke="#f59e0b" />
          <path d="M4 11l3-6 3 6M5.2 9h3.6" fill="none" stroke="#92400e" strokeWidth={1.2} />
        </g>
      ) : null}
      {bottleneck ? (
        <g transform={`translate(6 -9)`} aria-hidden>
          <rect width={severe ? 64 : 52} height={17} rx={8.5} fill={BOTTLENECK_COLOR} />
          <text x={severe ? 32 : 26} y={12} textAnchor="middle" fontSize="10.5" fontWeight="700" fill="#ffffff" style={{ direction: "rtl", unicodeBidi: "plaintext" }}>
            {severe ? "اختناق حاد" : "اختناق"}
          </text>
        </g>
      ) : null}
    </g>
  );
}

/* ════════════════════ اللوحة الجانبية ════════════════════ */

function ToneChip({ tone, mode }: { tone: MapTone; mode: KnowledgeMapView["mode"] }) {
  const style = TONE_STYLE[tone];
  return (
    <span className="chip" style={{ backgroundColor: style.fill, color: style.text, boxShadow: `inset 0 0 0 1px ${style.stroke}` }}>
      {toneLabel(tone, mode)}
    </span>
  );
}

function PanelPlaceholder({ view, onSelect }: { view: KnowledgeMapView; onSelect: (id: ID) => void }) {
  const isStudent = view.mode === "student";
  const titleOf = (id: ID) => view.nodes.find((node) => node.id === id)?.title ?? id;
  return (
    <div className="card space-y-4 p-4">
      <div className="flex items-start gap-2">
        <Target className="mt-0.5 h-5 w-5 text-brand-600" aria-hidden />
        <div>
          <h2 className="text-base font-extrabold text-ink-900">اختر مفهوماً من الخريطة</h2>
          <p className="mt-1 text-sm leading-6 text-ink-600">تظهر هنا تعريفه، صفحاته المعتمدة، مخرج التعلم المرتبط به، ومتطلباته السابقة واللاحقة.</p>
        </div>
      </div>

      {isStudent ? (
        <div data-testid="km-root-cause-list">
          <h3 className="mb-2 flex items-center gap-1.5 text-sm font-extrabold text-ink-900">
            <Route className="h-4 w-4 text-red-600" aria-hidden />
            المسارات السببية للتعثر
          </h3>
          {view.rootCausePaths.length === 0 ? (
            <p className="rounded-lg bg-emerald-700 p-3 text-sm text-white">لا يوجد حالياً مفهوم متعثر خلفه متطلب ضعيف. أحسنت!</p>
          ) : (
            <ul className="space-y-2">
              {view.rootCausePaths.map((path) => (
                <li key={path.targetId}>
                  <button type="button" onClick={() => onSelect(path.targetId)} className="w-full rounded-lg border border-red-300 border-t-4 border-t-red-700 bg-white p-2.5 text-start text-sm hover:bg-white" data-testid={`km-path-${path.targetId}`}>
                    <span className="block font-bold text-red-900">{titleOf(path.targetId)}</span>
                    <span className="mt-0.5 block text-xs leading-5 text-ink-700">{path.explanation}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div data-testid="km-bottleneck-list">
          <h3 className="mb-2 flex items-center gap-1.5 text-sm font-extrabold text-ink-900">
            <AlertTriangle className="h-4 w-4 text-red-700" aria-hidden />
            عقد الاختناق
          </h3>
          {view.bottleneckIds.length === 0 ? (
            <p className="rounded-lg bg-emerald-700 p-3 text-sm text-white">لا يتجاوز التعثر {Math.round(view.thresholds.bottleneckRate * 100)}% في أي مفهوم ضمن هذا النطاق.</p>
          ) : (
            <ol className="space-y-2">
              {view.bottleneckIds.map((id, index) => {
                const node = view.nodes.find((item) => item.id === id);
                if (!node?.group) return null;
                return (
                  <li key={id}>
                    <button type="button" onClick={() => onSelect(id)} className="w-full rounded-lg border border-red-300 border-t-4 border-t-red-700 bg-white p-2.5 text-start text-sm hover:bg-white" data-testid={`km-bottleneck-${id}`}>
                      <span className="flex items-center justify-between gap-2">
                        <span className="font-bold text-red-900">
                          {index + 1}. {node.title}
                        </span>
                        <span className="chip bg-red-700 text-white">{pct(node.group.strugglingRate * 100)}</span>
                      </span>
                      <span className="mt-0.5 block text-xs text-ink-600">
                        {node.group.struggling} من {node.group.assessed} طالباً • يؤثر على {node.group.downstreamCount} مفهوماً لاحقاً
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
          <p className="mt-2 text-xs text-ink-500">
            «متعثر» = فجوة تعلّم (إتقان &lt; {view.thresholds.partialFrom}%) أو تشخيص مفتوح لم يُعالَج بعد. يُعدّ المفهوم عقدة اختناق عند تجاوز {Math.round(view.thresholds.bottleneckRate * 100)}% (حاد من {Math.round(view.thresholds.severeRate * 100)}%) بعد تقييم {view.thresholds.minSample} طلبة على الأقل.
          </p>
        </div>
      )}
    </div>
  );
}

function Section({ title, icon, children }: { title: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="border-t border-ink-100 pt-3">
      <h3 className="mb-1.5 flex items-center gap-1.5 text-xs font-extrabold text-ink-700">
        {icon}
        {title}
      </h3>
      {children}
    </section>
  );
}

function LinkList({ items, onSelect, empty }: { items: Array<{ id: ID; title: string; tone: MapTone }>; onSelect: (id: ID) => void; empty: string }) {
  if (items.length === 0) return <p className="text-sm text-ink-500">{empty}</p>;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {items.map((item) => {
        const style = TONE_STYLE[item.tone];
        return (
          <li key={item.id}>
            <button
              type="button"
              onClick={() => onSelect(item.id)}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold hover:opacity-80"
              style={{ backgroundColor: style.fill, color: style.text, boxShadow: `inset 0 0 0 1px ${style.stroke}` }}
            >
              {item.title}
              <ChevronLeft className="h-3 w-3" aria-hidden />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function ConceptPanel({ view, node, onSelect, onClose }: { view: KnowledgeMapView; node: MapNode; onSelect: (id: ID | null) => void; onClose: () => void }) {
  const isStudent = view.mode === "student";
  const path = view.rootCausePaths.find((item) => item.targetId === node.id) ?? null;
  const titleOf = (id: ID) => view.nodes.find((item) => item.id === id)?.title ?? id;
  const toneOfId = (id: ID): MapTone => view.nodes.find((item) => item.id === id)?.tone ?? "unopened";

  return (
    <div className="card space-y-3 p-4" data-testid="km-concept-panel" data-concept={node.id}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-lg font-extrabold leading-7 text-ink-900" data-testid="km-panel-title">
            {node.title}
          </h2>
          <p className="text-xs text-ink-500">
            {node.lectureTitle} • {node.chapter}
          </p>
        </div>
        <button type="button" onClick={onClose} className="shrink-0 rounded-lg p-1.5 text-ink-500 hover:bg-ink-100" aria-label="إغلاق التفاصيل">
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <ToneChip tone={node.tone} mode={view.mode} />
        <span className="chip bg-ink-100 text-ink-700">{BLOOM_LABELS[node.bloomLevel]}</span>
        <span className="chip bg-ink-100 text-ink-700">{DIFFICULTY_LABELS[node.difficulty]}</span>
        {!node.inScope ? (
          <span className="chip bg-ink-600 text-white">
            <Lock className="h-3 w-3" aria-hidden />
            خارج النطاق المعتمد
          </span>
        ) : null}
      </div>

      {/* ── حالة الطالب أو الأرقام الجماعية ── */}
      {isStudent && node.student ? (
        <div className="rounded-xl bg-ink-50 p-3 text-sm" data-testid="km-student-state">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-ink-800">{MASTERY_LABELS[node.student.status]}</span>
            {node.student.score !== null ? <span className="ltr text-lg font-extrabold text-ink-900">{pct(node.student.score)}</span> : null}
          </div>
          {node.student.score !== null ? (
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white" role="img" aria-label={`إتقانك ${pct(node.student.score)}`}>
              <div className="h-full" style={{ width: `${Math.min(100, node.student.score)}%`, backgroundColor: TONE_STYLE[node.tone].stroke }} />
            </div>
          ) : (
            <p className="mt-1 text-xs text-ink-500">لم تُقيَّم في هذا المفهوم بعد.</p>
          )}
          {node.student.attempts > 0 ? <p className="mt-1.5 text-xs text-ink-500">عدد المحاولات: {node.student.attempts}{node.student.lastScore !== null ? ` • آخر درجة ${pct(node.student.lastScore)}` : ""}</p> : null}
          {node.student.diagnosis ? (
            <div className="mt-2 rounded-lg border border-amber-900 bg-amber-700 p-2 text-xs leading-5 text-white">
              <p className="font-bold">تشخيص مرشد: {node.student.diagnosis.label}</p>
              <p>{node.student.diagnosis.reason}</p>
              {node.student.diagnosis.pages.length > 0 ? <p className="mt-0.5">راجع ص. <span className="ltr">{node.student.diagnosis.pages.join("، ")}</span></p> : null}
            </div>
          ) : null}
          {node.student.openPlanId && node.student.openPlanStatus ? <p className="mt-2 text-xs font-semibold text-amber-800">خطة علاجية: {REMEDIAL_STATUS_LABELS[node.student.openPlanStatus]}</p> : null}
        </div>
      ) : null}

      {!isStudent && node.group ? (
        <div className="rounded-xl bg-ink-50 p-3 text-sm" data-testid="km-group-state">
          {node.group.assessed === 0 ? (
            <p className="text-ink-600">لم يُقيَّم أي طالب في هذا المفهوم ضمن النطاق الحالي.</p>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-ink-800">متوسط الإتقان الجماعي</span>
                <span className="ltr text-lg font-extrabold text-ink-900">{pct(node.group.average)}</span>
              </div>
              <div className="mt-2 flex h-2.5 overflow-hidden rounded-full bg-white" role="img" aria-label={`متقنون ${node.group.mastered}، فهم جزئي ${node.group.partial}، متعثرون ${node.group.struggling}`}>
                <div style={{ width: `${(node.group.mastered / node.group.assessed) * 100}%`, backgroundColor: TONE_STYLE.mastered.stroke }} />
                <div style={{ width: `${(node.group.partial / node.group.assessed) * 100}%`, backgroundColor: TONE_STYLE.reinforce.stroke }} />
                <div style={{ width: `${(node.group.struggling / node.group.assessed) * 100}%`, backgroundColor: TONE_STYLE.struggling.stroke }} />
              </div>
              <p className="mt-1.5 text-xs text-ink-600">
                متقنون {node.group.mastered} • فهم جزئي {node.group.partial} • متعثرون {node.group.struggling} (من {node.group.assessed} مُقيَّماً، المسجَّلون {node.group.enrolled})
              </p>
              {node.group.isBottleneck ? (
                <p className="mt-2 flex items-start gap-1.5 rounded-lg border border-red-900 bg-red-700 p-2 text-xs leading-5 text-white" data-testid="km-bottleneck-note">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span>
                    <strong>{node.group.bottleneckSeverity === "severe" ? "اختناق حاد" : "عقدة اختناق"}:</strong> يتعثر {pct(node.group.strugglingRate * 100)} من المُقيَّمين، وتعتمد عليه {node.group.downstreamCount} مفاهيم لاحقة. عالجه قبل المضي في اللاحق.
                  </span>
                </p>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      {/* ── المسار السببي (الطالب) ── */}
      {isStudent && node.tone === "struggling" ? (
        <div className="rounded-xl border border-red-300 border-t-4 border-t-red-700 bg-white p-3" data-testid="km-root-cause">
          <h3 className="mb-1.5 flex items-center gap-1.5 text-sm font-extrabold text-red-900">
            <GitBranch className="h-4 w-4" aria-hidden />
            المسار السببي للتعثر
          </h3>
          {path ? (
            <>
              <ol className="flex flex-wrap items-center gap-1.5 text-xs">
                {path.nodeIds.map((id, index) => {
                  const style = TONE_STYLE[toneOfId(id)];
                  const score = path.scores[index];
                  return (
                    <li key={id} className="flex items-center gap-1.5">
                      {index > 0 ? <ArrowLeft className="h-3.5 w-3.5 text-red-500" aria-hidden /> : null}
                      <button
                        type="button"
                        onClick={() => onSelect(id)}
                        className="rounded-lg px-2 py-1 font-semibold hover:opacity-80"
                        style={{ backgroundColor: style.fill, color: style.text, boxShadow: `inset 0 0 0 1px ${style.stroke}` }}
                      >
                        {titleOf(id)}
                        {score !== null && score !== undefined ? <span className="ltr ms-1 opacity-80">{pct(score)}</span> : null}
                      </button>
                    </li>
                  );
                })}
              </ol>
              <p className="mt-2 text-xs leading-5 text-ink-700">{path.explanation}</p>
              {path.rootId !== node.id ? (
                <p className="mt-1 text-xs text-ink-500">السبب الجذري المرجَّح: «{titleOf(path.rootId)}». عزّزه أولاً ثم عُد إلى هذا المفهوم.</p>
              ) : null}
            </>
          ) : (
            <p className="text-xs leading-5 text-ink-700">متطلباته السابقة كلها متقنة؛ فالفجوة في هذا المفهوم نفسه{node.student?.diagnosis ? ` (${node.student.diagnosis.label})` : ""}، وليست ناتجة عن ضعف سابق.</p>
          )}
        </div>
      ) : null}

      <Section title="تعريف المفهوم">
        <p className="text-sm leading-7 text-ink-700">{node.definition}</p>
        {node.keyPoints.length > 0 ? (
          <ul className="mt-2 space-y-1 text-xs text-ink-600">
            {node.keyPoints.map((point) => (
              <li key={`${point.label}-${point.page}`} className="flex items-start gap-1.5">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-400" aria-hidden />
                <span>
                  {point.label} <span className="ltr text-ink-400">(ص. {point.page})</span>
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </Section>

      <Section title="الصفحات المعتمدة المرتبطة به" icon={<BookOpenCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden />}>
        {node.approvedPages.length === 0 ? (
          <p className="text-sm text-ink-500">لم يعتمد المدرس بعد أياً من صفحات هذا المفهوم.</p>
        ) : (
          <div className="flex flex-wrap gap-1.5" data-testid="km-approved-pages">
            {node.approvedPages.map((page) => (
              <span key={page} className="chip ltr bg-emerald-700 text-white">
                ص. {page}
              </span>
            ))}
          </div>
        )}
        {node.approvedPages.length < node.pages.length ? (
          <p className="mt-1 text-xs text-ink-500">
            صفحات خارج النطاق المعتمد: <span className="ltr">{node.pages.filter((page) => !node.approvedPages.includes(page)).join("، ")}</span>
          </p>
        ) : null}
        {node.approvedRange ? (
          <p className="mt-1 text-xs text-ink-500">
            نطاق المحاضرة المعتمد: ص. <span className="ltr">{node.approvedRange.from}–{node.approvedRange.to}</span>
          </p>
        ) : null}
      </Section>

      <Section title="مخرج التعلم (CLO)">
        {node.clos.length === 0 ? (
          <p className="text-sm text-ink-500">لا مخرج مرتبط.</p>
        ) : (
          <ul className="space-y-1.5" data-testid="km-clos">
            {node.clos.map((clo) => (
              <li key={clo.id} className="rounded-lg bg-white p-2 text-xs leading-5 text-ink-700 ring-1 ring-brand-300">
                <span className="chip ltr me-1.5 bg-brand-600 text-white">{clo.code}</span>
                {clo.text}
                <span className="ms-1 text-ink-400">({BLOOM_LABELS[clo.bloomLevel]})</span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title={`المتطلبات السابقة (${node.prerequisites.length})`}>
        <LinkList items={node.prerequisites} onSelect={onSelect} empty="لا متطلبات سابقة؛ هذا مفهوم تأسيسي." />
      </Section>
      <Section title={`المفاهيم اللاحقة (${node.dependents.length})`}>
        <LinkList items={node.dependents} onSelect={onSelect} empty="لا مفاهيم تعتمد عليه مباشرة." />
      </Section>

      {isStudent && node.student ? <StartAction node={node} /> : null}
    </div>
  );
}

function StartAction({ node }: { node: MapNode }) {
  const student = node.student;
  if (!student) return null;
  const remedial = node.tone === "struggling" || node.tone === "reinforce";
  const label = remedial ? "ابدأ جلسة علاجية مع مرشد لهذا المفهوم" : node.tone === "mastered" ? "راجع المفهوم مع مرشد" : "ابدأ جلسة مع مرشد";
  const href = student.openPlanId ? `/student?plan=${encodeURIComponent(student.openPlanId)}` : `/student?concept=${encodeURIComponent(node.id)}`;

  if (!student.startable) {
    return (
      <div className="border-t border-ink-100 pt-3">
        <button type="button" disabled className="inline-flex w-full cursor-not-allowed items-center justify-center gap-2 rounded-lg bg-ink-200 px-3.5 py-2.5 text-sm font-semibold text-ink-500" data-testid="km-start-session">
          <Bot className="h-4 w-4" aria-hidden />
          {label}
        </button>
        <p className="mt-1.5 text-xs text-ink-500">{student.blockedReason}</p>
      </div>
    );
  }
  return (
    <div className="border-t border-ink-100 pt-3">
      <Link
        href={href}
        className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-brand-600 px-3.5 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
        data-testid="km-start-session"
        data-href={href}
      >
        <Bot className="h-4 w-4" aria-hidden />
        {label}
      </Link>
      <p className="mt-1.5 text-xs text-ink-500">{student.openPlanId ? "ستُفتح خطتك العلاجية المفتوحة لهذا المفهوم." : "ستبدأ جلسة مع مرشد داخل النطاق المعتمد لهذا المفهوم."}</p>
    </div>
  );
}
