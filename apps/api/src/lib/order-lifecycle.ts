import type { OrderStatus } from "@twiggy/shared";

const NEXT_STATUS_MAP: Record<OrderStatus, OrderStatus | null> = {
  PLACED: "ACCEPTED",
  ACCEPTED: "PREPARING",
  PREPARING: "OUT_FOR_DELIVERY",
  OUT_FOR_DELIVERY: "DELIVERED",
  DELIVERED: null,
  CANCELLED: null
};

const CANCELLABLE_STATUSES = new Set<OrderStatus>(["PLACED", "ACCEPTED"]);

export const ACTIVE_LIFECYCLE_STEPS: readonly OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED"
];

export function getNextOrderStatus(current: OrderStatus): OrderStatus | null {
  return NEXT_STATUS_MAP[current] ?? null;
}

export function canAdvanceOrderStatus(current: OrderStatus): boolean {
  return getNextOrderStatus(current) !== null;
}

export function canCancelOrder(current: OrderStatus): boolean {
  return CANCELLABLE_STATUSES.has(current);
}

export function buildOrderTimeline(current: OrderStatus) {
  if (current === "CANCELLED") {
    return {
      currentStatus: current,
      nextStatus: null,
      canCancel: false,
      steps: [
        { status: "PLACED", completed: true },
        { status: "CANCELLED", completed: true }
      ]
    };
  }

  const currentIndex = ACTIVE_LIFECYCLE_STEPS.indexOf(current);
  return {
    currentStatus: current,
    nextStatus: getNextOrderStatus(current),
    canCancel: canCancelOrder(current),
    steps: ACTIVE_LIFECYCLE_STEPS.map((status, idx) => ({
      status,
      completed: idx <= currentIndex
    }))
  };
}
