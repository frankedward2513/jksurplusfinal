import type { Order, Product } from '../types';

export function getSoldQuantitiesByBaleCode(
  orders: Order[],
  products: Product[],
): Map<string, number> {
  const productsById = new Map(products.map((product) => [product.id, product]));
  const quantities = new Map<string, number>();

  orders.forEach((order) => {
    if (order.status === 'cancelled') return;

    order.items.forEach((item) => {
      const baleCode = (item.baleCode || productsById.get(item.productId)?.baleCode || '')
        .trim()
        .toLowerCase();
      const quantity = Number(item.quantity);
      if (!baleCode || !Number.isFinite(quantity) || quantity <= 0) return;
      quantities.set(baleCode, (quantities.get(baleCode) || 0) + quantity);
    });
  });

  return quantities;
}
