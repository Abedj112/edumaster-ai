/** جانب المتصفح من البث اللحظي: اسم حدث DOM الذي ينشره RealtimeNotifier وتستمع إليه اللوحات. */
import type { RealtimeEvent } from "@/lib/realtime";

export const REALTIME_DOM_EVENT = "edumaster:realtime";

let connected = false;
export function setRealtimeConnected(value: boolean): void {
  connected = value;
}
export function isRealtimeConnected(): boolean {
  return connected;
}
export type { RealtimeEvent };
