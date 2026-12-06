import type { Order, Product } from '../types';

export interface BaleSales {
  quantitySold: number;
  salesMade: number;
}

export function getBaleSalesByCode(
  orders: Order[],
  products: Product[],
): Map<string, BaleSales> {
  const productsById = new Map(products.map((product) => [product.id, product]));
  const salesByBaleCode = new Map<string, BaleSales>();

  orders.forEach((order) => {
    if (order.status === 'cancelled') return;

    const lines = order.items.map((item) => {
      const product = productsById.get(item.productId);
      const quantity = Number(item.quantity);
      const itemPrice = Number(item.price);
      const productPrice = Number(product?.sellingPrice);
      const unitPrice =
        Number.isFinite(itemPrice) && itemPrice >= 0
          ? itemPrice
          : Number.isFinite(productPrice) && productPrice >= 0
            ? productPrice
            : 0;

      return {
        baleCode: (item.baleCode || product?.baleCode || '').trim().toLowerCase(),
        quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 0,
        lineAmount: unitPrice * (Number.isFinite(quantity) && quantity > 0 ? quantity : 0),
      };
    });

    const subtotal = lines.reduce((total, line) => total + line.lineAmount, 0);
    const discount = Math.min(Math.max(0, Number(order.discount) || 0), subtotal);

    lines.forEach(({ baleCode, quantity, lineAmount }) => {
      if (!baleCode || !quantity) return;
      const discountShare = subtotal > 0 ? discount * (lineAmount / subtotal) : 0;
      const baleSales = salesByBaleCode.get(baleCode) || { quantitySold: 0, salesMade: 0 };
      baleSales.quantitySold += quantity;
      baleSales.salesMade += Math.max(0, lineAmount - discountShare);
      salesByBaleCode.set(baleCode, baleSales);
    });
  });

  salesByBaleCode.forEach((sales) => {
    sales.salesMade = Math.round(sales.salesMade * 100) / 100;
  });

  return salesByBaleCode;
}

export function getSoldQuantitiesByBaleCode(
  orders: Order[],
  products: Product[],
): Map<string, number> {
  return new Map(
    [...getBaleSalesByCode(orders, products)].map(([baleCode, sales]) => [
      baleCode,
      sales.quantitySold,
    ]),
  );
}
