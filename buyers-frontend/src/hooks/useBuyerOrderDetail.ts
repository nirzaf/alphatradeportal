import { useQuery } from "@tanstack/react-query";
import { queryKeys, type OrderDetail } from "@alphatrade/shared";
import { getOrderDetail } from "@/api/orders";

export function useBuyerOrderDetail(orderNumber: string | null) {
  return useQuery<OrderDetail, Error>({
    queryKey: queryKeys.buyerOrderDetail(orderNumber ?? ""),
    enabled: Boolean(orderNumber),
    staleTime: 5_000,
    retry: 0,
    queryFn: ({ signal }) => getOrderDetail(orderNumber as string, signal),
  });
}
