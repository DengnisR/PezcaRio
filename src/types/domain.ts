export interface Client {
  id: number;
  name: string;
  description: string;
  created_at: string;
  dispatch_count?: number;
  total_kilos?: number;
  total_spent?: number;
  pending_amount?: number;
}

export interface Fisherman {
  id: number;
  name: string;
  boat_or_zone: string;
  active: number;
  created_at: string;
}

export interface FishType {
  id: number;
  name: string;
  price_per_kg: number;
  active: number;
  created_at: string;
}

export interface CatchFishermanShare {
  fisherman_id: number;
  fisherman_name: string;
  kilos_share: number;
}

export interface FishCatch {
  id: number;
  catch_date: string;
  fisherman_id: number;
  fisherman_name: string;
  fishermen: CatchFishermanShare[];
  fish_type_id: number | null;
  species: string;
  kilos: number;
  sold_kilos: number;
  remaining_kilos: number;
  price_per_kg: number;
  notes: string;
  created_at: string;
}

export type SaleStatus = 'pendiente' | 'entregado' | 'completado' | 'anulado';

export interface DispatchItem {
  id: number;
  dispatch_id: number;
  catch_id: number | null;
  fisherman_name: string;
  species: string;
  kilos: number;
  price_per_kg: number;
  subtotal: number;
}

export interface Dispatch {
  id: number;
  client_id: number;
  client_name: string;
  client_description: string;
  dispatch_date: string;
  total_kilos: number;
  total_amount: number;
  payment_received: number; // 0 = por cobrar, 1 = recibido
  status: SaleStatus;
  notes: string;
  created_at: string;
  items: DispatchItem[];
}

export interface FishermanDailyBreakdown {
  fisherman_id: number;
  fisherman_name: string;
  boat_or_zone: string;
  caught_kilos: number;
  dispatched_kilos: number;
  available_kilos: number;
  sold_value: number;
  catch_count: number;
}

export interface DailySummary {
  date: string;
  total_caught_kg: number;
  total_dispatched_kg: number;
  total_available_kg: number;
  total_sales_amount: number;
  total_paid_amount: number;
  total_unpaid_amount: number;
  dispatch_count: number;
  fisherman_count: number;
}

export interface AppSettings {
  currency_symbol: string;
  sync_endpoint: string;
}

export interface SyncQueueItem {
  id: number;
  entity: string;
  action: string;
  record_id: number | null;
  payload: string;
  status: 'pending' | 'synced' | 'error';
  error_message: string;
  created_at: string;
  synced_at: string | null;
}

export interface SyncStatus {
  pendingCount: number;
  lastSyncedAt: string | null;
  syncEndpoint: string;
}

export type SqlValue = string | number | null;
