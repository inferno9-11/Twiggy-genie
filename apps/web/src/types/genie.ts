import type { DietType, OrderStatus } from "@twiggy/shared";

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  address: string;
  city: string;
  diet: DietType;
  allergens: string[];
  defaultBudget: number | null;
}

export interface ToolTrace {
  id: string;
  name: string;
  status: "running" | "completed" | "error";
  argsSummary: string;
  resultSummary?: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  traces?: ToolTrace[];
}

export interface CartItemView {
  id: string;
  dishId: string;
  name: string;
  vegType: string;
  jainFriendly: boolean;
  allergens: string[];
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface CartView {
  id: string;
  restaurantId: string | null;
  restaurantName: string | null;
  items: CartItemView[];
  subtotal: number;
  deliveryFee: number;
  total: number;
  requiresHighValueConfirmation: boolean;
}

export interface OrderConfirmationView {
  confirmationId: string;
  expiresAt: string;
  deliveryAddress: string;
  requiresHighValueConfirmation: boolean;
  summary: CartView;
}

export interface OrderView {
  id: string;
  restaurantId: string;
  restaurant?: { id: string; name: string; city: string };
  status: OrderStatus;
  subtotal: number;
  deliveryFee: number;
  total: number;
  deliveryAddress: string;
  createdAt: string;
  items?: Array<{ id: string; dishId: string; name?: string; quantity: number; unitPrice: number }>;
}
