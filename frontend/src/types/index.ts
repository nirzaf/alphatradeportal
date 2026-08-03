export type Product = {
  id: number;
  name: string;
  category: string;
  pack: string;
  price: number;
  oldPrice?: number;
  stock: number;
  image?: string | null;
  badge?: string;
  min: number;
};

export type User = {
  id: number;
  email: string;
  name: string;
  role: "buyer" | "admin";
  status: string;
};

export type PortalStats = {
  activeBuyers: number;
  pendingBuyers: number;
  totalOrders: number;
  grossOrderValue: number;
  totalProducts: number;
  inStockProducts: number;
};

export type RetentionRow = {
  periodDays: number;
  rate: number;
  snapshotDate: string;
};

export type OrderRow = {
  id: string;
  date: string;
  amount: number;
  status: string;
  items: number;
  buyer?: string;
};

export type UserRetentionRow = {
  id: number;
  business: string;
  contact: string;
  status: string;
  lastActive: string;
  orders: number;
  retention7: number;
  retention30: number;
  retention90: number;
};

export type PortalData = {
  products: Product[];
  retention: RetentionRow[];
  userRetention: UserRetentionRow[];
  orders: OrderRow[];
  stats: PortalStats | null;
};

export type BuyerRow = {
  id: number;
  business: string;
  contact: string;
  district: string | null;
  type: string | null;
  status: string;
  spend: number;
  orders: number;
  lastActive: string;
};

export type LoginResponse = {
  access_token: string;
  token_type: string;
  user: User;
};
