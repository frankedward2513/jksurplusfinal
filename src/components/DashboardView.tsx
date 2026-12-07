import React, { useState, useMemo, useRef, useEffect } from 'react';
import { useStore } from '../context/StoreContext';
import {
  Calendar,
  DollarSign,
  TrendingUp,
  TrendingDown,
  Package,
  Layers,
  Percent,
  Filter,
  Users,
  ArrowRight,
  AlertTriangle,
  Clock3,
  CalendarDays,
  ReceiptText,
  Trophy,
} from 'lucide-react';
import type { ActiveTab } from './Navbar';
import { addMissingPosInflows, getLocalDateKey, isDateWithinFilter } from '../utils/financialInflow';
import { getBaleSalesByCode } from '../utils/baleSales';

type DateFilterPreset = 'all' | 'today' | 'last7' | 'this_month' | 'custom';

const MONTH_OPTIONS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const matchesMonthYearFilter = (dateKey: string, month: string, year: string) => {
  if (year && !/^\d{4}$/.test(year)) return false;
  return (!year || dateKey.startsWith(`${year}-`)) &&
    (!month || dateKey.slice(5, 7) === month.padStart(2, '0'));
};

const isValidDateKey = (dateKey: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return false;
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(`${dateKey}T00:00:00`);
  return !Number.isNaN(date.getTime()) &&
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day;
};

const formatDateInputValue = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

interface DashboardViewProps {
  onNavigate: (tab: ActiveTab) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({ onNavigate }) => {
  const {
    customers,
    orders,
    expenses,
    expenseAccounts,
    transactions,
    bales,
    products,
    categories,
    isCategoriesLoaded,
    isProductsLoaded,
    isOrdersLoaded,
    isBalesLoaded,
    hasBalesLoadError,
    hasSalesDataLoadError,
  } = useStore();

  const [dateFilter, setDateFilter] = useState<DateFilterPreset>('all');
  const [slowMovingCategory, setSlowMovingCategory] = useState('all');
  const [customStart, setCustomStart] = useState<string>('');
  const [customEnd, setCustomEnd] = useState<string>('');
  const [monthlyBreakdownMonth, setMonthlyBreakdownMonth] = useState('');
  const [monthlyBreakdownYear, setMonthlyBreakdownYear] = useState('');
  const [bestSellingMonth, setBestSellingMonth] = useState('');
  const [bestSellingYear, setBestSellingYear] = useState('');
  const [topCustomersMonth, setTopCustomersMonth] = useState(() => {
    return String(new Date().getMonth() + 1).padStart(2, '0');
  });
  const [topCustomersYear, setTopCustomersYear] = useState(() => {
    const now = new Date();
    return String(now.getFullYear());
  });
  const chartWrapperRef = useRef<HTMLDivElement>(null);
  const chartScrollRef = useRef<HTMLDivElement>(null);
  const [chartContainerWidth, setChartContainerWidth] = useState(850);
  const [chartStartDate, setChartStartDate] = useState('');
  const [chartEndDate, setChartEndDate] = useState('');
  const [chartDateFilter, setChartDateFilter] = useState<DateFilterPreset>('all');
  const [showGraphDateFilters, setShowGraphDateFilters] = useState(false);
  const [visibleFinancialSeries, setVisibleFinancialSeries] = useState<'both' | 'inflow' | 'outflow'>('both');
  const [hoveredChartPoint, setHoveredChartPoint] = useState<{
    dateStr: string;
    label: string;
    inflow: number;
    outflow: number;
    idx: number;
    series: 'inflow' | 'outflow';
  } | null>(null);

  useEffect(() => {
    if (!chartWrapperRef.current) return;
    const updateWidth = () => {
      if (chartWrapperRef.current) {
        const width = chartWrapperRef.current.clientWidth;
        if (width > 0) setChartContainerWidth(width);
      }
    };
    updateWidth();
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  const allInflowTransactions = useMemo(() => {
    const ordersById = new Map(orders.map((order) => [order.id, order]));

    return addMissingPosInflows(transactions, orders)
      .filter((transaction) => transaction.flowType === 'inflow')
      .map((transaction) => {
        const linkedOrder =
          (transaction.orderId ? ordersById.get(transaction.orderId) : undefined) ||
          orders.find((order) => transaction.description?.includes(order.orderNumber));
        const discount = Math.max(0, Number(linkedOrder?.discount) || 0);

        if (!linkedOrder || discount === 0) return transaction;

        const undiscountedTotal = linkedOrder.items.reduce((total, item) => {
          const price = Number(item.price);
          const quantity = Number(item.quantity);
          return Number.isFinite(price) && price >= 0 && Number.isFinite(quantity) && quantity > 0
            ? total + price * quantity
            : total;
        }, 0);
        const inflow = Number(transaction.inflow) || 0;

        // Older records may store the pre-discount subtotal; newer POS inflows are already net.
        if (undiscountedTotal <= 0 || Math.abs(inflow - undiscountedTotal) > 0.01) return transaction;

        return {
          ...transaction,
          inflow: Math.max(0, Number(linkedOrder.totalAmount) || 0),
        };
      });
  }, [transactions, orders]);

  // Date filtering logic
  const filteredData = useMemo(() => {
    const isInRange = (date: string | undefined) =>
      isDateWithinFilter(date, dateFilter, customStart, customEnd);
    const matchedOrders = orders.filter((order) => isInRange(order.createdAt));
    const matchedExpenses = expenses.filter((expense) => isInRange(expense.date || expense.createdAt));
    const matchedTransactions = transactions.filter((transaction) =>
      isInRange(transaction.date || transaction.createdAt),
    );
    const matchedInflows = allInflowTransactions.filter((transaction) =>
      isInRange(transaction.date || transaction.createdAt),
    );

    return {
      orders: matchedOrders,
      expenses: matchedExpenses,
      transactions: matchedTransactions,
      inflows: matchedInflows,
    };
  }, [orders, expenses, transactions, allInflowTransactions, dateFilter, customStart, customEnd]);
  const bestSellingYears = useMemo(() => {
    const years = new Set<string>();
    orders.forEach((order) => {
      const dateKey = getLocalDateKey(order.createdAt);
      if (dateKey) years.add(dateKey.slice(0, 4));
    });
    allInflowTransactions.forEach((transaction) => {
      const dateKey = getLocalDateKey(transaction.date || transaction.createdAt);
      if (dateKey) years.add(dateKey.slice(0, 4));
    });
    return [...years].sort((a, b) => b.localeCompare(a));
  }, [orders, allInflowTransactions]);
  const filteredBalePurchaseTotal = useMemo(
    () =>
      bales
        .filter((bale) => isDateWithinFilter(bale.createdAt, dateFilter, customStart, customEnd))
        .reduce((total, bale) => total + Math.max(0, Number(bale.totalPurchasePrice) || 0), 0),
    [bales, dateFilter, customStart, customEnd],
  );
  const baleSalesByCode = useMemo(
    () => getBaleSalesByCode(orders, products),
    [orders, products],
  );

  const bestSellingCategories = useMemo(() => {
    const categoryNames = new Map<string, string>();
    categories.forEach((category) => {
      const name = category.name.trim();
      if (!name) return;
      categoryNames.set(name.toLowerCase(), name);
      categoryNames.set(category.id.trim().toLowerCase(), name);
    });

    const productsById = new Map(products.map((product) => [product.id, product]));
    const productsByBaleCode = new Map(
      products
        .filter((product) => product.baleCode.trim())
        .map((product) => [product.baleCode.trim().toLowerCase(), product]),
    );
    const productsByName = new Map<string, (typeof products)[number] | null>();
    products.forEach((product) => {
      const name = product.name.trim().toLowerCase();
      if (name) productsByName.set(name, productsByName.has(name) ? null : product);
    });
    const totals = new Map<string, { unitsSold: number; salesAmount: number }>();

    filteredData.orders
      .filter((order) => {
        if (order.status === 'cancelled') return false;
        if (!bestSellingMonth && !bestSellingYear) return true;
        const dateKey = getLocalDateKey(order.createdAt);
        return !!dateKey && matchesMonthYearFilter(dateKey, bestSellingMonth, bestSellingYear);
      })
      .forEach((order) => {
        const lines = order.items.map((item) => {
          const itemName = item.name.trim().toLowerCase();
          const baleCode = item.baleCode?.trim().toLowerCase();
          const product =
            productsById.get(item.productId) ||
            (baleCode ? productsByBaleCode.get(baleCode) : undefined) ||
            (itemName ? productsByName.get(itemName) || undefined : undefined);
          const quantity = Number(item.quantity);
          const itemPrice = Number(item.price);
          const productPrice = Number(product?.sellingPrice);
          const unitPrice =
            Number.isFinite(itemPrice) && itemPrice >= 0
              ? itemPrice
              : Number.isFinite(productPrice) && productPrice >= 0
                ? productPrice
                : 0;
          const categoryValues = [product?.category, item.category]
            .map((value) => value?.trim())
            .filter((value): value is string => Boolean(value));
          const knownCategory = categoryValues
            .map((value) => categoryNames.get(value.toLowerCase()))
            .find((value): value is string => Boolean(value));
          const category =
            (knownCategory?.toLowerCase() !== 'uncategorized' ? knownCategory : null) ||
            categoryValues.find((value) => value.toLowerCase() !== 'uncategorized') ||
            null;

          return {
            category,
            quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 0,
            lineAmount: unitPrice * (Number.isFinite(quantity) && quantity > 0 ? quantity : 0),
          };
        });
        const subtotal = lines.reduce((sum, line) => sum + line.lineAmount, 0);
        const discount = Math.min(Math.max(0, Number(order.discount) || 0), subtotal);

        lines.forEach(({ category, quantity, lineAmount }) => {
          if (!category || !quantity) return;
          const discountShare = subtotal > 0 ? discount * (lineAmount / subtotal) : 0;
          const categoryTotal = totals.get(category) || { unitsSold: 0, salesAmount: 0 };
          categoryTotal.unitsSold += quantity;
          categoryTotal.salesAmount += Math.max(0, lineAmount - discountShare);
          totals.set(category, categoryTotal);
        });
      });

    return [...totals.entries()]
      .map(([name, total]) => ({
        name,
        unitsSold: total.unitsSold,
        salesAmount: Math.round(total.salesAmount * 100) / 100,
      }))
      .sort((a, b) => b.unitsSold - a.unitsSold || b.salesAmount - a.salesAmount || a.name.localeCompare(b.name));
  }, [filteredData.orders, categories, products, bestSellingMonth, bestSellingYear]);
  const isBestSellingCategoriesLoaded = isCategoriesLoaded && isProductsLoaded && isOrdersLoaded;
  const totalCategoryUnitsSold = bestSellingCategories.reduce((sum, category) => sum + category.unitsSold, 0);
  const bestSellingTotalSales = bestSellingCategories.reduce(
    (total, category) => total + category.salesAmount,
    0,
  );

  const salesInflows = useMemo(() => {
    return allInflowTransactions.map((transaction) => ({
      date: transaction.date || transaction.createdAt,
      amount: Number(transaction.inflow) || 0,
    }));
  }, [allInflowTransactions]);

  // 6 KPIs Calculations
  const kpis = useMemo(() => {
    const totalSales = filteredData.inflows.reduce(
      (sum, transaction) => sum + (Number(transaction.inflow) || 0),
      0,
    );

    // 2. Total Expenses (Outflows from transactions; fallback to expenses list if no transactions exist)
    const totalExpensesFromTx = filteredData.transactions
      .filter((t) => t.flowType === 'outflow')
      .reduce((sum, t) => sum + (t.outflow || 0), 0);

    const totalExpensesFromList = filteredData.expenses.reduce((sum, e) => sum + e.amount, 0);
    const recordedExpenses = transactions.length > 0 ? totalExpensesFromTx : totalExpensesFromList;
    const totalExpenses = recordedExpenses + filteredBalePurchaseTotal;

    // Gross profit is the net receipt total less the sold items' recorded cost.
    const receiptTotal = filteredData.orders
      .filter((order) => order.status !== 'cancelled')
      .reduce((sum, order) => sum + Math.max(0, Number(order.totalAmount) || 0), 0);
    let cogs = 0;
    filteredData.orders
      .filter((o) => o.status !== 'cancelled')
      .forEach((order) => {
        order.items.forEach((item) => {
          const costPrice = Number(item.costPrice);
          const quantity = Number(item.quantity);
          if (Number.isFinite(costPrice) && costPrice >= 0 && Number.isFinite(quantity) && quantity > 0) {
            cogs += costPrice * quantity;
          }
        });
      });
    const grossProfit = receiptTotal - cogs;

    // 4. Net Profit (Gross Profit - Total Expenses or Sales - Expenses)
    const netProfit = totalSales - totalExpenses;

    // Value remaining bale stock at purchase cost, subtracting the cost of sold pieces.
    const remainingAssets = bales.reduce((sum, bale) => {
      const totalPurchasePrice = Number(bale.totalPurchasePrice);
      const purchaseCost = Number.isFinite(totalPurchasePrice) && totalPurchasePrice > 0
        ? totalPurchasePrice
        : 0;
      const storedCostPerPiece = Number(bale.pricePerPiece);
      const quantityPurchase = Number(bale.quantityPurchase);
      const costPerPiece =
        Number.isFinite(storedCostPerPiece) && storedCostPerPiece > 0
          ? storedCostPerPiece
          : Number.isFinite(quantityPurchase) && quantityPurchase > 0
            ? purchaseCost / quantityPurchase
            : 0;
      const soldQuantity =
        baleSalesByCode.get(bale.baleCode.trim().toLowerCase())?.quantitySold || 0;

      return sum + Math.max(0, purchaseCost - soldQuantity * costPerPiece);
    }, 0);

    return {
      totalCustomers: customers.length,
      totalSales,
      totalExpenses,
      grossProfit,
      netProfit,
      remainingAssets,
    };
  }, [
    filteredData,
    orders,
    customers,
    transactions.length,
    filteredBalePurchaseTotal,
    bales,
    baleSalesByCode,
  ]);
  const isBaleExpensesReady = isBalesLoaded && !hasBalesLoadError;
  const baleExpensesStatus = hasBalesLoadError ? 'Unavailable' : !isBalesLoaded ? 'Loading...' : undefined;

  // Monthly performance breakdown data
  const monthlyBreakdown = useMemo(() => {
    const monthMap: Record<string, { monthKey: string; label: string; inflow: number; outflow: number }> = {};

    transactions.forEach((tx) => {
      if (tx.flowType !== 'outflow') return;
      const dateKey = getLocalDateKey(tx.date || tx.createdAt);
      if (!dateKey) return;
      const key = dateKey.slice(0, 7);
      const [year, month] = key.split('-').map(Number);
      const label = new Date(year, month - 1, 1).toLocaleString('default', { month: 'long', year: 'numeric' });

      if (!monthMap[key]) {
        monthMap[key] = { monthKey: key, label, inflow: 0, outflow: 0 };
      }
      monthMap[key].outflow += Number(tx.outflow) || 0;
    });

    bales.forEach((bale) => {
      const dateKey = getLocalDateKey(bale.createdAt);
      if (!dateKey) return;
      const key = dateKey.slice(0, 7);
      const [year, month] = key.split('-').map(Number);
      const label = new Date(year, month - 1, 1).toLocaleString('default', { month: 'long', year: 'numeric' });

      if (!monthMap[key]) {
        monthMap[key] = { monthKey: key, label, inflow: 0, outflow: 0 };
      }
      monthMap[key].outflow += Math.max(0, Number(bale.totalPurchasePrice) || 0);
    });

    salesInflows.forEach((sale) => {
      const dateKey = getLocalDateKey(sale.date);
      if (!dateKey) return;
      const key = dateKey.slice(0, 7);
      const [year, month] = key.split('-').map(Number);
      const label = new Date(year, month - 1, 1).toLocaleString('default', { month: 'long', year: 'numeric' });
      if (!monthMap[key]) monthMap[key] = { monthKey: key, label, inflow: 0, outflow: 0 };
      monthMap[key].inflow += sale.amount;
    });

    const sorted = Object.values(monthMap).sort((a, b) => b.monthKey.localeCompare(a.monthKey));
    return sorted.map((item) => {
      const net = item.inflow - item.outflow;
      const margin = item.inflow > 0 ? (net / item.inflow) * 100 : 0;
      return {
        ...item,
        netProfit: net,
        margin: margin.toFixed(1),
      };
    });
  }, [transactions, salesInflows, bales]);
  const monthlyBreakdownYears = useMemo(
    () =>
      [...new Set(monthlyBreakdown.map((row) => row.monthKey.slice(0, 4)))].sort((a, b) =>
        b.localeCompare(a),
      ),
    [monthlyBreakdown],
  );
  const filteredMonthlyBreakdown = useMemo(
    () =>
      monthlyBreakdown.filter((row) =>
        matchesMonthYearFilter(row.monthKey, monthlyBreakdownMonth, monthlyBreakdownYear),
      ),
    [monthlyBreakdown, monthlyBreakdownMonth, monthlyBreakdownYear],
  );

  const topCustomers = useMemo(() => {
    const customerTotals = new Map<string, { name: string; totalSpent: number }>();

    orders.forEach((order) => {
      if (order.status === 'cancelled') return;
      const dateKey = getLocalDateKey(order.createdAt);
      if (!dateKey || !matchesMonthYearFilter(dateKey, topCustomersMonth, topCustomersYear)) return;

      const name = (order.customerName || '').trim().replace(/\s+/g, ' ');
      const key = name.toLowerCase();
      if (
        !key ||
        ['walk-in', 'walk in', 'walk-in customer', 'walk in customer'].includes(key)
      ) {
        return;
      }

      const customer = customerTotals.get(key) || { name, totalSpent: 0 };
      customer.totalSpent += Number(order.totalAmount) || 0;
      customerTotals.set(key, customer);
    });

    return [...customerTotals.values()]
      .sort((a, b) => b.totalSpent - a.totalSpent || a.name.localeCompare(b.name))
      .slice(0, 10);
  }, [orders, topCustomersMonth, topCustomersYear]);

  const topCustomerYears = useMemo(() => {
    const years = new Set<string>([String(new Date().getFullYear())]);
    orders.forEach((order) => {
      const dateKey = getLocalDateKey(order.createdAt);
      if (dateKey) years.add(dateKey.slice(0, 4));
    });
    return [...years].sort((a, b) => b.localeCompare(a));
  }, [orders]);

  const lowStockCategories = useMemo(() => {
    const categoryTotals = new Map<string, { name: string; availableUnits: number; productCount: number }>();
    products.forEach((product) => {
      const name = product.category?.trim() || 'Uncategorized';
      const key = name.toLowerCase();
      const category = categoryTotals.get(key) || { name, availableUnits: 0, productCount: 0 };
      category.availableUnits += Number(product.availableQuantity) || 0;
      category.productCount += 1;
      categoryTotals.set(key, category);
    });

    return [...categoryTotals.values()]
      .filter((category) => category.availableUnits < 50)
      .sort((a, b) => a.availableUnits - b.availableUnits || a.name.localeCompare(b.name));
  }, [products]);

  const expenseAccountTotals = useMemo(() => {
    const totals = new Map<string, number>();
    const now = new Date();
    const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    expenses.forEach((expense) => {
      const dateKey = getLocalDateKey(expense.date || expense.createdAt);
      if (!dateKey || dateKey.slice(0, 7) !== currentMonthKey) return;
      const key = expense.accountId || expense.accountName;
      totals.set(key, (totals.get(key) || 0) + (Number(expense.amount) || 0));
    });

    return expenseAccounts
      .map((account) => ({
        id: account.id,
        name: account.name,
        total: totals.get(account.id) ?? totals.get(account.name) ?? 0,
      }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 5);
  }, [expenseAccounts, expenses]);

  const forecastSummary = useMemo(() => {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const dailySales: number[] = [];

    for (let dayOffset = 29; dayOffset >= 0; dayOffset -= 1) {
      const day = new Date(today);
      day.setDate(today.getDate() - dayOffset);
      const dateKey = getLocalDateKey(day.toISOString());
      dailySales.push(
        salesInflows
          .filter((sale) => getLocalDateKey(sale.date) === dateKey)
          .reduce((sum, sale) => sum + sale.amount, 0),
      );
    }

    const dailyForecast = dailySales.reduce(
      (smoothed, actual, index) => index === 0 ? actual : 0.3 * actual + 0.7 * smoothed,
      0,
    );

    return [
      { label: 'Next day', value: dailyForecast },
      { label: 'Next week', value: dailyForecast * 7 },
      { label: 'Next month', value: dailyForecast * 30 },
    ];
  }, [salesInflows]);

  const slowMovingProductsByCategory = useMemo(() => {
    const lastSoldByProduct = new Map<string, string>();
    orders
      .filter((order) => order.status !== 'cancelled')
      .forEach((order) => {
        const saleDate = getLocalDateKey(order.createdAt);
        if (!saleDate) return;
        order.items.forEach((item) => {
          const lastSold = lastSoldByProduct.get(item.productId);
          if (!lastSold || saleDate > lastSold) lastSoldByProduct.set(item.productId, saleDate);
        });
      });

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const slowMovingProducts = products
      .filter((product) => product.availableQuantity > 0)
      .map((product) => {
        const lastSoldDate = lastSoldByProduct.get(product.id);
        const referenceDate = lastSoldDate || getLocalDateKey(product.createdAt);
        if (!referenceDate) return null;
        const [year, month, day] = referenceDate.split('-').map(Number);
        const date = new Date(year, month - 1, day);
        const idleDays = Math.max(0, Math.floor((today.getTime() - date.getTime()) / 86_400_000));
        return { ...product, idleDays };
      })
      .filter((product): product is NonNullable<typeof product> => product !== null)
      .sort((a, b) => b.idleDays - a.idleDays || a.name.localeCompare(b.name));

    const categoryMap = new Map<string, typeof slowMovingProducts>();
    slowMovingProducts.forEach((product) => {
      const category = product.category?.trim() || 'Uncategorized';
      const categoryProducts = categoryMap.get(category) || [];
      if (categoryProducts.length < 10) {
        categoryProducts.push(product);
        categoryMap.set(category, categoryProducts);
      }
    });

    return Array.from(categoryMap.entries()).sort(([categoryA], [categoryB]) =>
      categoryA.localeCompare(categoryB),
    );
  }, [orders, products]);

  const slowMovingCategories = useMemo(
    () => slowMovingProductsByCategory.map(([category]) => category),
    [slowMovingProductsByCategory],
  );

  const visibleSlowMovingProductsByCategory = useMemo(
    () =>
      slowMovingCategory === 'all'
        ? slowMovingProductsByCategory
        : slowMovingProductsByCategory.filter(([category]) => category === slowMovingCategory),
    [slowMovingCategory, slowMovingProductsByCategory],
  );

  // Graph points generation for the Line Graph (Sales Inflow vs Expense Outflow)
  const lineGraphData = useMemo(() => {
    const points: { label: string; dateStr: string; inflow: number; outflow: number }[] = [];
    if (
      (chartStartDate && !isValidDateKey(chartStartDate)) ||
      (chartEndDate && !isValidDateKey(chartEndDate)) ||
      (chartStartDate && chartEndDate && chartStartDate > chartEndDate)
    ) {
      return points;
    }

    const now = new Date();
    const todayKey = getLocalDateKey(
      `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`,
    );
    const recentStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 9);
    const recentStartKey = getLocalDateKey(
      `${recentStart.getFullYear()}-${String(recentStart.getMonth() + 1).padStart(2, '0')}-${String(recentStart.getDate()).padStart(2, '0')}`,
    );
    if (!todayKey || !recentStartKey) return points;

    const inflowsByDate: Record<string, number> = {};
    const outflowsByDate: Record<string, number> = {};
    let startDateKey = chartStartDate || recentStartKey;

    salesInflows.forEach((sale) => {
      const dateKey = getLocalDateKey(sale.date);
      if (!dateKey || dateKey > todayKey) return;
      if (!chartStartDate) startDateKey = dateKey < startDateKey ? dateKey : startDateKey;
      inflowsByDate[dateKey] = (inflowsByDate[dateKey] || 0) + sale.amount;
    });

    transactions.forEach((transaction) => {
      if (transaction.flowType !== 'outflow') return;
      const dateKey = getLocalDateKey(transaction.date || transaction.createdAt);
      if (!dateKey || dateKey > todayKey) return;
      if (!chartStartDate) startDateKey = dateKey < startDateKey ? dateKey : startDateKey;
      outflowsByDate[dateKey] =
        (outflowsByDate[dateKey] || 0) + (Number(transaction.outflow) || 0);
    });

    const [startYear, startMonth, startDay] = startDateKey.split('-').map(Number);
    const startDate = new Date(startYear, startMonth - 1, startDay);
    const endDateKey = chartEndDate && chartEndDate < todayKey ? chartEndDate : todayKey;
    const [endYear, endMonth, endDay] = endDateKey.split('-').map(Number);
    const endDate = new Date(endYear, endMonth - 1, endDay);
    for (const d = startDate; d <= endDate; d.setDate(d.getDate() + 1)) {
      const dateStr = getLocalDateKey(
        `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
      );
      if (!dateStr) continue;
      if (chartEndDate && dateStr > chartEndDate) continue;
      const label = d.toLocaleDateString('default', { month: 'short', day: 'numeric' });

      points.push({
        label,
        dateStr,
        inflow: inflowsByDate[dateStr] || 0,
        outflow: outflowsByDate[dateStr] || 0,
      });
    }

    return points;
  }, [transactions, orders, salesInflows, chartStartDate, chartEndDate]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (chartScrollRef.current) {
        chartScrollRef.current.scrollLeft = chartScrollRef.current.scrollWidth;
      }
    }, 60);
    return () => clearTimeout(timer);
  }, [lineGraphData, chartContainerWidth]);

  // SVG dimensions & scaling
  const maxVal = Math.max(
    ...lineGraphData.map((p) =>
      Math.max(
        visibleFinancialSeries !== 'outflow' ? p.inflow : 0,
        visibleFinancialSeries !== 'inflow' ? p.outflow : 0,
      ),
    ),
    1000,
  );
  const chartHeight = 260;
  const padding = { top: 60, right: 30, bottom: 40, left: 30 };
  const availablePlotWidth = Math.max(340, chartContainerWidth - 68);
  const pointGap = Math.max(
    76,
    Math.floor((availablePlotWidth - padding.left - padding.right) / 9),
  );
  const chartWidth = padding.left + padding.right + Math.max(0, lineGraphData.length - 1) * pointGap;
  const graphH = chartHeight - padding.top - padding.bottom;

  const getX = (idx: number) => padding.left + idx * pointGap;
  const getY = (val: number) => padding.top + graphH - (val / maxVal) * graphH;

  const inflowPoints = visibleFinancialSeries !== 'outflow'
    ? lineGraphData.map((p, i) => `${getX(i)},${getY(p.inflow)}`).join(' ')
    : '';
  const outflowPoints = visibleFinancialSeries !== 'inflow'
    ? lineGraphData.map((p, i) => `${getX(i)},${getY(p.outflow)}`).join(' ')
    : '';
  const hasInvalidChartDateRange = Boolean(
    (chartStartDate && !isValidDateKey(chartStartDate)) ||
    (chartEndDate && !isValidDateKey(chartEndDate)) ||
    (chartStartDate && chartEndDate && chartStartDate > chartEndDate),
  );
  const setChartDatePreset = (filter: DateFilterPreset) => {
    setChartDateFilter(filter);
    if (filter === 'custom') return;
    if (filter === 'all') {
      setChartStartDate('');
      setChartEndDate('');
      return;
    }

    const now = new Date();
    const today = formatDateInputValue(now);
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (filter === 'last7') start.setDate(start.getDate() - 6);
    if (filter === 'this_month') start.setDate(1);

    setChartStartDate(formatDateInputValue(start));
    setChartEndDate(today);
  };

  return (
    <div className="space-y-8 animate-fade-in pb-12">
      {/* Top Header & Date Range Filter */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-5 rounded-2xl glass-panel">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
            Executive Performance Dashboard
          </h1>
          <p className="text-xs sm:text-sm text-stone-300">
            Real-time financial, inventory & operational KPIs for EXINS Jksur+ Novaliches
          </p>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-stone-950/70 border border-orange-500/20 text-xs overflow-x-auto max-w-full">
            <Filter className="w-3.5 h-3.5 text-orange-400 ml-1.5 shrink-0" />
            <button
              onClick={() => setDateFilter('all')}
              className={`px-2 py-1 rounded-lg transition font-medium cursor-pointer shrink-0 ${
                dateFilter === 'all' ? 'bg-orange-600 text-white shadow-sm' : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              All time
            </button>
            <button
              onClick={() => setDateFilter('today')}
              className={`px-2 py-1 rounded-lg transition font-medium cursor-pointer shrink-0 ${
                dateFilter === 'today' ? 'bg-orange-600 text-white shadow-sm' : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              Today
            </button>
            <button
              onClick={() => setDateFilter('last7')}
              className={`px-2 py-1 rounded-lg transition font-medium cursor-pointer shrink-0 ${
                dateFilter === 'last7' ? 'bg-orange-600 text-white shadow-sm' : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              Last 7d
            </button>
            <button
              onClick={() => setDateFilter('this_month')}
              className={`px-2 py-1 rounded-lg transition font-medium cursor-pointer shrink-0 ${
                dateFilter === 'this_month' ? 'bg-orange-600 text-white shadow-sm' : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              This month
            </button>
            <button
              onClick={() => setDateFilter('custom')}
              className={`px-2 py-1 rounded-lg transition font-medium cursor-pointer shrink-0 ${
                dateFilter === 'custom' ? 'bg-orange-600 text-white shadow-sm' : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              Custom
            </button>
          </div>

          {dateFilter === 'custom' && (
            <div className="flex items-center gap-2 text-xs bg-stone-950/80 p-1.5 rounded-xl border border-orange-500/30">
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="dashboard-custom-date bg-transparent text-stone-200 text-xs focus:outline-none"
              />
              <span className="text-stone-500">to</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="dashboard-custom-date bg-transparent text-stone-200 text-xs focus:outline-none"
              />
            </div>
          )}
        </div>
      </div>

      {/* 6 Key Performance Indicators (KPI Cards - 2 cols on mobile for balanced aesthetic) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2.5 sm:gap-4">
        {/* Unique POS Customers */}
        <div className="p-3.5 sm:p-5 rounded-2xl glass-panel glass-panel-hover relative overflow-hidden group">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] sm:text-xs font-semibold uppercase tracking-wider text-stone-400 truncate">
              Total Customers
            </span>
            <div className="p-1.5 sm:p-2 rounded-xl bg-blue-500/20 text-blue-400 group-hover:scale-110 transition">
              <Users className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
          </div>
          <div className="text-xl sm:text-2xl font-black text-blue-300">{kpis.totalCustomers}</div>
          <p className="text-[10px] sm:text-[11px] text-stone-400 mt-1 truncate">Unique customer names</p>
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-gradient-to-r from-blue-500 to-cyan-500 opacity-60" />
        </div>

        {/* Total Sales */}
        <div className="p-3.5 sm:p-5 rounded-2xl glass-panel glass-panel-hover relative overflow-hidden group">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] sm:text-xs font-semibold uppercase tracking-wider text-stone-400 truncate">Total Sales</span>
            <div className="p-1.5 sm:p-2 rounded-xl bg-emerald-500/20 text-emerald-400 group-hover:scale-110 transition">
              <TrendingUp className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
          </div>
          <div className="text-xl sm:text-2xl font-black text-emerald-400 truncate">₱{kpis.totalSales.toLocaleString()}</div>
          <p className="text-[10px] sm:text-[11px] text-stone-400 mt-1 truncate">Revenue inflows</p>
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-gradient-to-r from-emerald-500 to-teal-500 opacity-60" />
        </div>

        {/* Total Expenses */}
        <div className="p-3.5 sm:p-5 rounded-2xl glass-panel glass-panel-hover relative overflow-hidden group">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] sm:text-xs font-semibold uppercase tracking-wider text-stone-400 truncate">Total Expenses</span>
            <div className="p-1.5 sm:p-2 rounded-xl bg-rose-500/20 text-rose-400 group-hover:scale-110 transition">
              <TrendingDown className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
          </div>
          <div className="text-xl sm:text-2xl font-black text-rose-400 truncate">
            {baleExpensesStatus ?? `₱${kpis.totalExpenses.toLocaleString()}`}
          </div>
          <p className="text-[10px] sm:text-[11px] text-stone-400 mt-1 truncate">
            {hasBalesLoadError
              ? 'Bale purchase data unavailable'
              : !isBalesLoaded
                ? 'Loading bale purchase data...'
                : 'Includes Bale Purchase'}
          </p>
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-gradient-to-r from-rose-500 to-red-600 opacity-60" />
        </div>

        {/* Gross Profit */}
        <div className="p-3.5 sm:p-5 rounded-2xl glass-panel glass-panel-hover relative overflow-hidden group">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] sm:text-xs font-semibold uppercase tracking-wider text-stone-400 truncate">Gross Profit</span>
            <div className="p-1.5 sm:p-2 rounded-xl bg-amber-500/20 text-amber-400 group-hover:scale-110 transition">
              <Percent className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
          </div>
          <div className="text-xl sm:text-2xl font-black text-amber-300 truncate">₱{kpis.grossProfit.toLocaleString()}</div>
          <p className="text-[10px] sm:text-[11px] text-stone-400 mt-1 truncate">Revenue minus COGS</p>
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-gradient-to-r from-amber-500 to-yellow-500 opacity-60" />
        </div>

        {/* Net Profit */}
        <div className="p-3.5 sm:p-5 rounded-2xl glass-panel glass-panel-hover relative overflow-hidden group">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] sm:text-xs font-semibold uppercase tracking-wider text-stone-400 truncate">Net Profit</span>
            <div className="p-1.5 sm:p-2 rounded-xl bg-cyan-500/20 text-cyan-400 group-hover:scale-110 transition">
              <DollarSign className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
          </div>
          <div
            className={`text-xl sm:text-2xl font-black truncate ${
              !isBaleExpensesReady
                ? 'text-stone-400'
                : kpis.netProfit >= 0
                  ? 'text-emerald-400'
                  : 'text-red-400'
            }`}
          >
            {baleExpensesStatus ?? `₱${kpis.netProfit.toLocaleString()}`}
          </div>
          <p className="text-[10px] sm:text-[11px] text-stone-400 mt-1 truncate">Net balance</p>
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-gradient-to-r from-cyan-500 to-blue-500 opacity-60" />
        </div>

        {/* Unsold Items */}
        <div className="p-3.5 sm:p-5 rounded-2xl glass-panel glass-panel-hover relative overflow-hidden group">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] sm:text-xs font-semibold uppercase tracking-wider text-stone-400 truncate">Unsold Items</span>
            <div className="p-1.5 sm:p-2 rounded-xl bg-purple-500/20 text-purple-400 group-hover:scale-110 transition">
              <Package className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
          </div>
          <div className="text-xl sm:text-2xl font-black text-purple-300 truncate">
            {hasBalesLoadError || hasSalesDataLoadError
              ? 'Unavailable'
              : !isBalesLoaded || !isOrdersLoaded || !isProductsLoaded
                ? 'Loading...'
                : `₱${kpis.remainingAssets.toLocaleString()}`}
          </div>
          <p className="text-[10px] sm:text-[11px] text-stone-400 mt-1 truncate">
            Bale cost less sold items' cost
          </p>
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-gradient-to-r from-purple-500 to-pink-500 opacity-60" />
        </div>
      </div>

      {/* Sales and Expense Comparison in a Line Graph with Legend */}
      <div ref={chartWrapperRef} className="p-6 rounded-2xl glass-panel space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-orange-500/20">
          <div>
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-orange-400" />
              <span>Sales and Expense Inflow/Outflow Comparison</span>
            </h2>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 text-xs font-semibold">
            <div className="relative">
              <button
                type="button"
                aria-label="Toggle custom graph date range"
                aria-controls="dashboard-chart-date-filters"
                aria-expanded={showGraphDateFilters}
                onClick={() => setShowGraphDateFilters((isOpen) => !isOpen)}
                className={`rounded-lg border p-2 transition ${
                  showGraphDateFilters || chartStartDate || chartEndDate
                    ? 'border-orange-500/50 bg-orange-500/10 text-orange-300'
                    : 'border-stone-700 text-stone-400 hover:border-orange-500/40 hover:text-orange-300'
                }`}
                title="Select graph date range"
              >
                <Calendar className="h-4 w-4" />
              </button>
              {showGraphDateFilters && (
                <div
                  id="dashboard-chart-date-filters"
                  className="dashboard-chart-date-popover absolute right-full top-0 z-30 mr-0 w-40 max-w-[calc(100vw-2rem)] rounded-xl border border-orange-500/20 bg-stone-950 p-3 shadow-xl sm:mr-2 sm:w-[27rem]"
                >
                  <div className="flex items-center gap-1 p-1 rounded-xl bg-stone-950/70 border border-orange-500/20 text-xs overflow-x-auto max-w-full">
                    <Filter className="w-3.5 h-3.5 text-orange-400 ml-1.5 shrink-0" />
                    <button
                      type="button"
                      onClick={() => setChartDatePreset('all')}
                      className={`px-2 py-1 rounded-lg transition font-medium cursor-pointer shrink-0 ${
                        chartDateFilter === 'all' ? 'bg-orange-600 text-white shadow-sm' : 'text-stone-400 hover:text-stone-200'
                      }`}
                    >
                      All time
                    </button>
                    <button
                      type="button"
                      onClick={() => setChartDatePreset('today')}
                      className={`px-2 py-1 rounded-lg transition font-medium cursor-pointer shrink-0 ${
                        chartDateFilter === 'today' ? 'bg-orange-600 text-white shadow-sm' : 'text-stone-400 hover:text-stone-200'
                      }`}
                    >
                      Today
                    </button>
                    <button
                      type="button"
                      onClick={() => setChartDatePreset('last7')}
                      className={`px-2 py-1 rounded-lg transition font-medium cursor-pointer shrink-0 ${
                        chartDateFilter === 'last7' ? 'bg-orange-600 text-white shadow-sm' : 'text-stone-400 hover:text-stone-200'
                      }`}
                    >
                      Last 7d
                    </button>
                    <button
                      type="button"
                      onClick={() => setChartDatePreset('this_month')}
                      className={`px-2 py-1 rounded-lg transition font-medium cursor-pointer shrink-0 ${
                        chartDateFilter === 'this_month' ? 'bg-orange-600 text-white shadow-sm' : 'text-stone-400 hover:text-stone-200'
                      }`}
                    >
                      This month
                    </button>
                    <button
                      type="button"
                      onClick={() => setChartDatePreset('custom')}
                      className={`px-2 py-1 rounded-lg transition font-medium cursor-pointer shrink-0 ${
                        chartDateFilter === 'custom' ? 'bg-orange-600 text-white shadow-sm' : 'text-stone-400 hover:text-stone-200'
                      }`}
                    >
                      Custom
                    </button>
                  </div>

                  {chartDateFilter === 'custom' && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs bg-stone-950/80 p-1.5 rounded-xl border border-orange-500/30">
                      <input
                        id="dashboard-chart-start-date"
                        type="date"
                        aria-label="Graph start date"
                        value={chartStartDate}
                        onChange={(event) => setChartStartDate(event.target.value)}
                        className="dashboard-custom-date dashboard-chart-date-input bg-transparent text-stone-200 text-xs focus:outline-none"
                      />
                      <span className="shrink-0 text-stone-500">to</span>
                      <input
                        id="dashboard-chart-end-date"
                        type="date"
                        aria-label="Graph end date"
                        value={chartEndDate}
                        onChange={(event) => setChartEndDate(event.target.value)}
                        className="dashboard-custom-date dashboard-chart-date-input bg-transparent text-stone-200 text-xs focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setChartDatePreset('all')}
                        disabled={!chartStartDate && !chartEndDate}
                        className="dashboard-chart-date-clear shrink-0 rounded-lg border border-orange-500/30 px-2 py-1 text-xs font-semibold text-orange-300 transition hover:bg-orange-500/10 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        Clear
                      </button>
                    </div>
                  )}
                  {chartDateFilter === 'custom' && hasInvalidChartDateRange && (
                    <p className="mt-2 text-xs text-rose-400" role="alert">
                      Enter valid dates as YYYY-MM-DD and keep the start date on or before the end date.
                    </p>
                  )}
                </div>
              )}
            </div>
            <label htmlFor="dashboard-chart-series" className="sr-only">
              Graph series
            </label>
            <select
              id="dashboard-chart-series"
              aria-label="Graph series"
              value={visibleFinancialSeries}
              onChange={(event) => {
                const series = event.target.value;
                if (series === 'both' || series === 'inflow' || series === 'outflow') {
                  setVisibleFinancialSeries(series);
                }
              }}
              className="glass-input rounded-lg px-3 py-2 text-xs font-semibold"
            >
              <option value="both">Both</option>
              <option value="inflow">Sales Inflow</option>
              <option value="outflow">Expense Outflow</option>
            </select>
          </div>
        </div>

        {/* Pinned Y-Axis + Horizontally Scrollable Plot Area */}
        <div className="relative rounded-2xl bg-stone-950/80 border border-stone-800/80 overflow-hidden">
          <div className="flex items-stretch relative">
            <div className="w-16 shrink-0 flex flex-col justify-between pt-[60px] pb-[40px] text-right pr-2 select-none border-r border-stone-800/80 z-10 bg-stone-950/90 backdrop-blur-sm">
              {[1, 0.75, 0.5, 0.25, 0].map((pct, idx) => {
                const value = Math.round(maxVal * pct);
                return (
                  <div key={idx} className="text-[10px] font-mono text-stone-400">
                    ₱{value >= 1000 ? `${(value / 1000).toFixed(value % 1000 === 0 ? 0 : 1)}k` : value}
                  </div>
                );
              })}
            </div>

            <div
              ref={chartScrollRef}
              aria-label="Sales and expense history chart"
              className="flex-1 min-w-0 overflow-x-auto scrollbar-thin scrollbar-thumb-orange-500/40 hover:scrollbar-thumb-orange-500 scrollbar-track-stone-900 pb-3 pt-2"
            >
              {lineGraphData.length === 0 ? (
                <p className="px-4 py-16 text-center text-sm text-stone-400">
                  No graph data is available for this date range.
                </p>
              ) : (
                <div style={{ width: `${chartWidth}px` }}>
                <svg viewBox={`0 0 ${chartWidth} ${chartHeight}`} className="w-full h-auto overflow-visible select-none">
                  {[0, 0.25, 0.5, 0.75, 1].map((pct, idx) => {
                    const y = padding.top + graphH * (1 - pct);
                    return (
                      <line
                        key={idx}
                        x1={0}
                        y1={y}
                        x2={chartWidth}
                        y2={y}
                        stroke="rgba(249, 115, 22, 0.15)"
                        strokeDasharray="4 4"
                      />
                    );
                  })}

                  {visibleFinancialSeries !== 'outflow' && (
                    <polyline
                      fill="none"
                      stroke="#10b981"
                      strokeWidth="3.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={inflowPoints}
                    />
                  )}
                  {visibleFinancialSeries !== 'inflow' && (
                    <polyline
                      fill="none"
                      stroke="#f43f5e"
                      strokeWidth="3.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={outflowPoints}
                    />
                  )}

                  {lineGraphData.map((d, idx) => {
                    const x = getX(idx);
                    const yInflow = getY(d.inflow);
                    const yOutflow = getY(d.outflow);
                    const isHoveredPoint = hoveredChartPoint?.idx === idx;
                    const isInflowHovered = isHoveredPoint && hoveredChartPoint?.series === 'inflow';
                    const isOutflowHovered = isHoveredPoint && hoveredChartPoint?.series === 'outflow';
                    const tooltipWidth = 144;
                    const tooltipX = Math.max(
                      tooltipWidth / 2 + 4,
                      Math.min(chartWidth - tooltipWidth / 2 - 4, x),
                    );

                    return (
                      <g
                        key={d.dateStr}
                      >
                        {isHoveredPoint && (
                          <line
                            x1={x}
                            y1={padding.top}
                            x2={x}
                            y2={padding.top + graphH}
                            stroke="rgba(255, 255, 255, 0.3)"
                            strokeDasharray="3 3"
                          />
                        )}
                        {visibleFinancialSeries !== 'outflow' && (
                          <circle
                            cx={x}
                            cy={yInflow}
                            r={isInflowHovered ? 7 : 5}
                            fill="#10b981"
                            stroke="#064e3b"
                            strokeWidth="2"
                            className="cursor-pointer"
                            onMouseEnter={() => setHoveredChartPoint({ ...d, idx, series: 'inflow' })}
                            onMouseLeave={() => setHoveredChartPoint(null)}
                          />
                        )}
                        {visibleFinancialSeries !== 'inflow' && (
                          <circle
                            cx={x}
                            cy={yOutflow}
                            r={isOutflowHovered ? 7 : 5}
                            fill="#f43f5e"
                            stroke="#881337"
                            strokeWidth="2"
                            className="cursor-pointer"
                            onMouseEnter={() => setHoveredChartPoint({ ...d, idx, series: 'outflow' })}
                            onMouseLeave={() => setHoveredChartPoint(null)}
                          />
                        )}
                        {(isInflowHovered || isOutflowHovered) && hoveredChartPoint && (
                          <g pointerEvents="none">
                            <rect
                              x={tooltipX - tooltipWidth / 2}
                              y={Math.max(4, (isInflowHovered ? yInflow : yOutflow) - 48)}
                              width={tooltipWidth}
                              height="40"
                              rx="8"
                              fill="#ffffff"
                              stroke={isInflowHovered ? '#10b981' : '#f43f5e'}
                            />
                            <text
                              x={tooltipX}
                              y={Math.max(4, (isInflowHovered ? yInflow : yOutflow) - 48) + 15}
                              textAnchor="middle"
                              className={`text-[10px] font-semibold ${
                                isInflowHovered ? 'fill-emerald-700' : 'fill-rose-700'
                              }`}
                            >
                              {isInflowHovered ? 'Sales Inflow' : 'Expense Outflow'}
                            </text>
                            <text
                              x={tooltipX}
                              y={Math.max(4, (isInflowHovered ? yInflow : yOutflow) - 48) + 31}
                              textAnchor="middle"
                              className={`text-[11px] font-mono font-bold ${
                                isInflowHovered ? 'fill-emerald-700' : 'fill-rose-700'
                              }`}
                            >
                              ₱{(isInflowHovered ? hoveredChartPoint.inflow : hoveredChartPoint.outflow).toLocaleString()}
                            </text>
                          </g>
                        )}
                        <text
                          x={x}
                          y={chartHeight - 12}
                          textAnchor="middle"
                          className="text-[10px] fill-stone-400 font-mono"
                        >
                          {d.label}
                        </text>
                      </g>
                    );
                  })}
                </svg>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Monthly Performance Breakdown Summary Table */}
      <div className="p-6 rounded-2xl glass-panel space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-orange-500/20">
          <div>
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              <Layers className="w-5 h-5 text-orange-400" />
              <span>Monthly Performance Breakdown Summary</span>
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-stone-300">
            <Calendar className="h-4 w-4 text-orange-400" />
            <label htmlFor="dashboard-monthly-breakdown-month">Month</label>
            <select
              id="dashboard-monthly-breakdown-month"
              value={monthlyBreakdownMonth}
              onChange={(event) => setMonthlyBreakdownMonth(event.target.value)}
              className="cursor-pointer rounded-xl border border-orange-500/30 bg-stone-900 px-3 py-2 text-white"
            >
              <option value="">All months</option>
              {MONTH_OPTIONS.map((month, index) => (
                <option key={month} value={String(index + 1).padStart(2, '0')}>
                  {month}
                </option>
              ))}
            </select>
            <label htmlFor="dashboard-monthly-breakdown-year">Year</label>
            <select
              id="dashboard-monthly-breakdown-year"
              value={monthlyBreakdownYear}
              onChange={(event) => setMonthlyBreakdownYear(event.target.value)}
              className="w-24 cursor-pointer rounded-lg border border-orange-500/30 bg-stone-900 px-2 py-1.5 text-stone-100 focus:border-orange-500 focus:outline-none"
            >
              <option value="">Any</option>
              {monthlyBreakdownYears.map((year) => (
                <option key={year} value={year}>
                  {year}
                </option>
              ))}
            </select>
            <span className="text-xs px-3 py-1 rounded-full bg-orange-500/10 border border-orange-500/30 text-orange-400 font-mono">
              {filteredMonthlyBreakdown.length} Recorded Months
            </span>
          </div>
        </div>

        {filteredMonthlyBreakdown.length === 0 ? (
          <div className="text-center py-10 text-stone-400 space-y-2">
            <p className="text-sm">
              {monthlyBreakdown.length === 0
                ? 'No monthly performance records yet.'
                : 'No monthly performance records match this month and year.'}
            </p>
            <p className="text-xs text-stone-400">
              As you record sales in POS or Shop, and disbursements in Expenses, monthly breakdown summaries will automatically compute here.
            </p>
          </div>
        ) : (
          <div className="max-h-[17rem] overflow-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="sticky top-0 z-10 border-b border-orange-500/20 bg-stone-950 text-stone-400 uppercase tracking-wider text-[11px]">
                  <th className="py-3 px-4">Period / Month</th>
                  <th className="py-3 px-4 text-right">Sales Inflow</th>
                  <th className="py-3 px-4 text-right">Expense Outflow</th>
                  <th className="py-3 px-4 text-right">Net Operating Profit</th>
                  <th className="py-3 px-4 text-right">Profit Margin (%)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-800/60 font-mono">
                {filteredMonthlyBreakdown.map((row) => (
                  <tr key={row.monthKey} className="hover:bg-stone-800/40 transition">
                    <td className="py-3.5 px-4 font-sans font-semibold text-white">{row.label}</td>
                    <td className="py-3.5 px-4 text-right font-medium text-emerald-400">
                      ₱{row.inflow.toLocaleString()}
                    </td>
                    <td className="py-3.5 px-4 text-right font-medium text-rose-400">
                      ₱{row.outflow.toLocaleString()}
                    </td>
                    <td
                      className={`py-3.5 px-4 text-right font-bold ${
                        row.netProfit >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {row.netProfit >= 0 ? '+' : ''}₱{row.netProfit.toLocaleString()}
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <span
                        className={`inline-block px-2.5 py-0.5 rounded-full font-bold text-xs ${
                          Number(row.margin) >= 20
                            ? 'bg-emerald-500/20 text-emerald-400'
                            : Number(row.margin) >= 0
                            ? 'bg-amber-500/20 text-amber-400'
                            : 'bg-rose-500/20 text-rose-400'
                        }`}
                      >
                        {row.margin}%
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <section aria-label="Additional business insights" className="space-y-5">
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          <div className="p-5 sm:p-6 rounded-2xl glass-panel space-y-4">
            <div className="flex flex-col gap-3 border-b border-orange-500/20 pb-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <h2 className="flex items-center gap-2 text-lg font-bold leading-tight text-white">
                  <Trophy className="h-5 w-5 shrink-0 text-emerald-400" />
                  Best-selling categories
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs sm:justify-end">
                <Calendar className="h-4 w-4 text-orange-400" />
                <label htmlFor="dashboard-best-selling-month" className="text-stone-300">
                  Month
                </label>
                <select
                  id="dashboard-best-selling-month"
                  value={bestSellingMonth}
                  onChange={(event) => setBestSellingMonth(event.target.value)}
                  className="w-28 cursor-pointer rounded-lg border border-orange-500/30 bg-stone-900 px-2 py-1.5 text-stone-100 focus:border-orange-500 focus:outline-none"
                >
                  <option value="">Any</option>
                  {MONTH_OPTIONS.map((month, index) => (
                    <option key={month} value={String(index + 1).padStart(2, '0')}>
                      {month}
                    </option>
                  ))}
                </select>
                <label htmlFor="dashboard-best-selling-year" className="text-stone-300">
                  Year
                </label>
                <select
                  id="dashboard-best-selling-year"
                  value={bestSellingYear}
                  onChange={(event) => setBestSellingYear(event.target.value)}
                  className="w-24 cursor-pointer rounded-lg border border-orange-500/30 bg-stone-900 px-2 py-1.5 text-stone-100 focus:border-orange-500 focus:outline-none"
                >
                  <option value="">Any</option>
                  {bestSellingYears.map((year) => (
                    <option key={year} value={year}>
                      {year}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {hasSalesDataLoadError ? (
              <p className="py-8 text-center text-sm text-red-300" role="alert">
                Could not load category sales. Check your connection and reload the dashboard.
              </p>
            ) : !isBestSellingCategoriesLoaded ? (
              <p className="py-8 text-center text-sm text-stone-400">Loading category sales...</p>
            ) : bestSellingCategories.length === 0 ? (
              <p className="py-8 text-center text-sm text-stone-400">
                No category sales match the selected date filters.
              </p>
            ) : (
              <div className="max-h-72 overflow-y-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 border-b border-stone-800 bg-stone-950 text-[10px] uppercase tracking-wider text-stone-500">
                    <tr>
                      <th className="py-2.5 pr-3">Category</th>
                      <th className="px-3 py-2.5 text-right">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <span>Units sold</span>
                          <span
                            aria-label="Total units sold"
                            className="whitespace-nowrap rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-semibold normal-case tracking-normal text-emerald-300"
                          >
                            {totalCategoryUnitsSold.toLocaleString()}
                          </span>
                        </div>
                      </th>
                      <th className="py-2.5 pl-3 text-right">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <span>Total amount</span>
                          <span
                            aria-label="Total sales amount"
                            className="whitespace-nowrap rounded-md border border-orange-500/30 bg-orange-500/10 px-1.5 py-0.5 font-semibold normal-case tracking-normal text-orange-300"
                          >
                            ₱{bestSellingTotalSales.toLocaleString(undefined, {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </span>
                        </div>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-800/70">
                    {bestSellingCategories.map((category, index) => (
                      <tr key={category.name} className="text-stone-300">
                        <td className="py-3 pr-3">
                          <span className="mr-2 font-mono text-stone-500">
                            {String(index + 1).padStart(2, '0')}
                          </span>
                          {category.name}
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold text-emerald-300">
                          {category.unitsSold.toLocaleString()}
                        </td>
                        <td className="py-3 pl-3 text-right font-mono font-semibold text-orange-300">
                          ₱{category.salesAmount.toLocaleString(undefined, {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="p-5 sm:p-6 rounded-2xl glass-panel space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-orange-500/20 pb-3">
              <div>
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                  <AlertTriangle className="w-5 h-5 text-amber-400" />
                  Low stock watchlist
                </h2>
              </div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-full px-2.5 py-1">
                {lowStockCategories.length} categories
              </span>
            </div>
            {lowStockCategories.length === 0 ? (
              <p className="py-8 text-center text-sm text-stone-400">All categories have at least 50 units in stock.</p>
            ) : (
              <div className="max-h-72 overflow-y-auto divide-y divide-stone-700/50">
                {lowStockCategories.slice(0, 8).map((category) => (
                  <div key={category.name.toLowerCase()} className="flex items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-stone-200">{category.name}</p>
                      <p className="text-xs text-stone-500 truncate">
                        {category.productCount} {category.productCount === 1 ? 'product' : 'products'}
                      </p>
                    </div>
                    <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${
                      category.availableUnits <= 0
                        ? 'bg-rose-500/15 text-rose-300'
                        : 'bg-amber-500/15 text-amber-300'
                    }`}>
                      {category.availableUnits <= 0 ? 'Out of stock' : `${category.availableUnits} units`}
                    </span>
                  </div>
                ))}
                {lowStockCategories.length > 8 && (
                  <button
                    type="button"
                    onClick={() => onNavigate('inventory')}
                    className="w-full pt-3 text-left text-xs font-semibold text-orange-300 hover:text-orange-200"
                  >
                    View all {lowStockCategories.length} low-stock categories
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          <div className="p-5 sm:p-6 rounded-2xl glass-panel space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-orange-500/20 pb-3">
              <div>
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                  <ReceiptText className="w-5 h-5 text-rose-400" />
                  Expense accounts
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('finance')}
                className="inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-orange-300 hover:text-orange-200"
              >
                View details <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            {expenseAccountTotals.length === 0 ? (
              <p className="py-8 text-center text-sm text-stone-400">Expense accounts will appear here once set up.</p>
            ) : (
              <div className="space-y-3">
                {expenseAccountTotals.map((account, index) => {
                  const maxSpend = expenseAccountTotals[0].total || 1;
                  return (
                    <div key={account.id}>
                      <div className="flex items-center justify-between gap-3 text-sm mb-1.5">
                        <span className="min-w-0 truncate text-stone-200">
                          <span className="inline-flex w-6 text-xs font-bold text-stone-500">{index + 1}.</span>
                          {account.name}
                        </span>
                        <span className="shrink-0 font-semibold text-rose-300">₱{account.total.toLocaleString()}</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-stone-900/70 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-rose-600 to-orange-400"
                          style={{ width: `${Math.max(0, (account.total / maxSpend) * 100)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="p-5 sm:p-6 rounded-2xl glass-panel space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-orange-500/20 pb-3">
              <div>
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                  <CalendarDays className="w-5 h-5 text-sky-400" />
                  Sales forecast summary
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('forecasting')}
                className="inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-orange-300 hover:text-orange-200"
              >
                View details <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {forecastSummary.map((forecast) => (
                <div key={forecast.label} className="rounded-xl border border-sky-400/15 bg-sky-500/[0.06] p-4">
                  <p className="text-xs font-medium text-stone-400">{forecast.label}</p>
                  <p className="mt-1 text-lg font-black text-sky-300">₱{Math.round(forecast.value).toLocaleString()}</p>
                </div>
              ))}
            </div>
          </div>
        </div>

        <section aria-labelledby="dashboard-top-customers" className="space-y-4 rounded-2xl p-6 glass-panel">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-orange-500/20 pb-3">
            <h2 id="dashboard-top-customers" className="flex items-center gap-2 text-lg font-bold text-white">
              <Trophy className="h-5 w-5 text-amber-400" />
              Top 10 Customers
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-stone-300">
              <Calendar className="h-4 w-4 text-orange-400" />
              <label htmlFor="dashboard-top-customers-month">Month</label>
              <select
                id="dashboard-top-customers-month"
                value={topCustomersMonth}
                onChange={(event) => setTopCustomersMonth(event.target.value)}
                className="cursor-pointer rounded-xl border border-orange-500/30 bg-stone-900 px-3 py-2 text-white"
              >
                <option value="">Any</option>
                {MONTH_OPTIONS.map((month, index) => (
                  <option key={month} value={String(index + 1).padStart(2, '0')}>
                    {month}
                  </option>
                ))}
              </select>
              <label htmlFor="dashboard-top-customers-year">Year</label>
              <select
                id="dashboard-top-customers-year"
                value={topCustomersYear}
                onChange={(event) => setTopCustomersYear(event.target.value)}
                className="cursor-pointer rounded-xl border border-orange-500/30 bg-stone-900 px-3 py-2 text-white"
              >
                <option value="">Any</option>
                {topCustomerYears.map((year) => (
                  <option key={year} value={year}>
                    {year}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {topCustomers.length === 0 ? (
            <p className="py-8 text-center text-sm text-stone-400">
              No customer sales match the selected date filters.
            </p>
          ) : (
            <ol className="grid gap-2 sm:grid-cols-2">
              {topCustomers.map((customer, index) => (
                <li
                  key={customer.name.toLowerCase()}
                  className="flex min-w-0 items-center gap-3 rounded-xl border border-orange-500/15 bg-stone-950/50 p-3"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-orange-500/30 bg-stone-900 font-mono text-xs font-bold text-orange-300">
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold text-white">
                    {customer.name}
                  </span>
                  <span className="shrink-0 font-mono text-sm font-bold text-emerald-400">
                    ₱{customer.totalSpent.toLocaleString()}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>

        <div className="p-4 sm:p-6 rounded-3xl glass-panel space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-orange-500/20 pb-3">
            <div>
              <h2 className="text-lg font-bold text-white flex items-center gap-2">
                <Clock3 className="w-5 h-5 text-orange-400" />
                Slow-moving products
              </h2>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2 overflow-x-auto pb-1 text-xs">
              <span className="flex shrink-0 items-center gap-1 pr-1 font-semibold text-stone-400">
                <Filter className="h-3.5 w-3.5 text-orange-400" />
                Categories:
              </span>
              <button
                type="button"
                onClick={() => setSlowMovingCategory('all')}
                aria-pressed={slowMovingCategory === 'all'}
                className={`shrink-0 rounded-full px-3.5 py-1.5 font-medium transition ${
                  slowMovingCategory === 'all'
                    ? 'bg-orange-600 text-white'
                    : 'border border-stone-800 bg-stone-900/80 text-stone-400 hover:text-white'
                }`}
              >
                All Items
              </button>
              {slowMovingCategories.map((category) => {
                const categoryColor =
                  categories.find((item) => item.name.toLowerCase() === category.toLowerCase())?.color ||
                  '#ea580c';
                return (
                  <button
                    key={category}
                    type="button"
                    onClick={() => setSlowMovingCategory(category)}
                    aria-pressed={slowMovingCategory === category}
                    className={`flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 font-medium transition ${
                      slowMovingCategory.toLowerCase() === category.toLowerCase()
                        ? 'bg-orange-600 text-white'
                        : 'border border-stone-800 bg-stone-900/80 text-stone-400 hover:text-white'
                    }`}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: categoryColor }}
                    />
                    {category}
                  </button>
                );
              })}
            </div>
            <span className="whitespace-nowrap rounded-xl border border-orange-500/20 bg-orange-500/10 px-3 py-2 text-xs font-semibold text-orange-300">
              {visibleSlowMovingProductsByCategory.reduce((total, [, items]) => total + items.length, 0)} items found
            </span>
          </div>
          {visibleSlowMovingProductsByCategory.length === 0 ? (
            <p className="py-8 text-center text-sm text-stone-400">Add products to see slow-moving inventory.</p>
          ) : (
            <div className="space-y-5">
              {visibleSlowMovingProductsByCategory.map(([category, categoryProducts]) => (
                <div key={category} className="space-y-3">
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-orange-500/15 bg-stone-950/50 px-3.5 py-2.5">
                    <h3 className="text-sm font-bold text-white">{category}</h3>
                    <span className="whitespace-nowrap rounded-full bg-stone-800/80 px-2.5 py-1 text-[10px] font-semibold text-stone-400">
                      {categoryProducts.length} {categoryProducts.length === 1 ? 'product' : 'products'}
                    </span>
                  </div>
                  <div className="overflow-x-auto rounded-2xl border border-orange-500/15 bg-stone-950/30">
                    <table className="w-full min-w-[36rem] border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-orange-500/20 text-[10px] uppercase tracking-wider text-stone-400">
                          <th scope="col" className="px-4 py-3 font-semibold">Image</th>
                          <th scope="col" className="px-4 py-3 font-semibold">Product Name</th>
                          <th scope="col" className="px-4 py-3 font-semibold">Product Code</th>
                          <th scope="col" className="px-4 py-3 text-right font-semibold">Days not sold</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-800/80">
                        {categoryProducts.map((product) => (
                          <tr key={product.id} className="text-stone-200 transition-colors hover:bg-stone-800/40">
                            <td className="px-4 py-2.5">
                              <div className="flex h-12 w-12 items-center justify-center overflow-hidden rounded-xl border border-stone-800 bg-stone-900">
                                {product.imageUrl ? (
                                  <img
                                    src={product.imageUrl}
                                    alt={product.name}
                                    className="h-full w-full object-cover"
                                    loading="lazy"
                                  />
                                ) : (
                                  <span className="px-1 text-center text-[9px] font-medium text-stone-500">
                                    No Pic
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="max-w-xs truncate px-4 py-3 font-sans font-bold text-white" title={product.name}>
                              {product.name}
                            </td>
                            <td className="max-w-xs truncate px-4 py-3 font-mono text-[11px] text-orange-300" title={product.barcode || product.id}>
                              {product.barcode || product.id}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-right">
                              <span className="inline-flex min-w-20 justify-center rounded-full border border-orange-500/25 bg-orange-500/10 px-2.5 py-1 font-mono font-bold text-orange-300">
                                {product.idleDays} {product.idleDays === 1 ? 'day' : 'days'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
