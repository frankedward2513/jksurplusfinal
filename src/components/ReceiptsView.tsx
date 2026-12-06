import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, Filter, ReceiptText, Trash2 } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { Order } from '../types';
import { addMissingPosInflows, isDateWithinFilter } from '../utils/financialInflow';
import { PAGE_SIZE, Pagination } from './Pagination';
import { ReceiptModal } from './ReceiptModal';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';

type ReceiptDateFilter = 'all' | 'today' | 'last7' | 'this_month' | 'custom';

export const ReceiptsView: React.FC = () => {
  const {
    currentUser,
    orders,
    transactions,
    isDarkMode,
    categories,
    products,
    isCategoriesLoaded,
    isProductsLoaded,
    isOrdersLoaded,
    hasSalesDataLoadError,
    deleteReceipt,
  } = useStore();
  const [dateFilter, setDateFilter] = useState<ReceiptDateFilter>('all');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Order | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const receipts = useMemo(() => {
    return orders
      .filter((order) => {
        if (!order.id.startsWith('pos_') && !order.orderNumber.startsWith('POS-')) return false;
        return isDateWithinFilter(order.createdAt, dateFilter, customStart, customEnd);
      })
      .slice()
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [orders, dateFilter, customStart, customEnd]);
  const categoriesByReceipt = useMemo(() => {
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
    const result = new Map<string, string[]>();

    receipts.forEach((order) => {
      const receiptCategories = new Set<string>();
      order.items.forEach((item) => {
        const itemName = item.name.trim().toLowerCase();
        const baleCode = item.baleCode?.trim().toLowerCase();
        const product =
          productsById.get(item.productId) ||
          (baleCode ? productsByBaleCode.get(baleCode) : undefined) ||
          (itemName ? productsByName.get(itemName) || undefined : undefined);
        const categoryValues = [product?.category, item.category]
          .map((value) => value?.trim())
          .filter((value): value is string => Boolean(value));
        const knownCategory = categoryValues
          .map((value) => categoryNames.get(value.toLowerCase()))
          .find((value): value is string => Boolean(value));
        const category =
          (knownCategory?.toLowerCase() !== 'uncategorized' ? knownCategory : null) ||
          categoryValues.find((value) => value.toLowerCase() !== 'uncategorized');
        if (category) receiptCategories.add(category);
      });
      result.set(order.id, [...receiptCategories].sort((a, b) => a.localeCompare(b)));
    });

    return result;
  }, [receipts, categories, products]);
  const isReceiptCategoryDataLoaded = isCategoriesLoaded && isProductsLoaded && isOrdersLoaded;
  const receiptCategoryOptions = useMemo(
    () =>
      [...new Set([...categoriesByReceipt.values()].flat())]
        .sort((a, b) => a.localeCompare(b)),
    [categoriesByReceipt],
  );
  useEffect(() => {
    if (
      selectedCategory !== 'all' &&
      !receiptCategoryOptions.some((category) => category.toLowerCase() === selectedCategory.toLowerCase())
    ) {
      setSelectedCategory('all');
      setCurrentPage(1);
    }
  }, [selectedCategory, receiptCategoryOptions]);
  const categoryFilteredReceipts = useMemo(
    () =>
      selectedCategory === 'all'
        ? receipts
        : receipts.filter((order) =>
            categoriesByReceipt
              .get(order.id)
              ?.some((category) => category.toLowerCase() === selectedCategory.toLowerCase()),
          ),
    [receipts, categoriesByReceipt, selectedCategory],
  );

  const inflowTransactions = useMemo(
    () =>
      addMissingPosInflows(transactions, orders).filter(
        (transaction) =>
          transaction.flowType === 'inflow' &&
          isDateWithinFilter(transaction.date || transaction.createdAt, dateFilter, customStart, customEnd),
      ),
    [transactions, orders, dateFilter, customStart, customEnd],
  );

  const handleDateFilterChange = (filter: ReceiptDateFilter) => {
    setDateFilter(filter);
    setCurrentPage(1);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      const deleted = await deleteReceipt(deleteTarget.id);
      if (deleted) {
        setDeleteTarget(null);
        setCurrentPage(1);
        if (selectedOrder?.id === deleteTarget.id) setSelectedOrder(null);
      }
    } finally {
      setIsDeleting(false);
    }
  };

  const visibleReceipts = categoryFilteredReceipts.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );
  const paymentTotals = useMemo(
    () =>
      inflowTransactions.reduce(
        (totals, order) => {
          if (order.paymentMethod === 'cash' || order.paymentMethod === 'gcash') {
            totals[order.paymentMethod] += Number(order.inflow) || 0;
          }
          return totals;
        },
        { cash: 0, gcash: 0 },
      ),
    [inflowTransactions],
  );
  const totalInflow = useMemo(
    () => inflowTransactions.reduce((total, transaction) => total + (Number(transaction.inflow) || 0), 0),
    [inflowTransactions],
  );

  if (currentUser.role !== 'owner' && currentUser.role !== 'staff') {
    return (
      <div role="alert" className="rounded-2xl border border-red-500/30 bg-red-950/50 p-4 text-sm text-red-200">
        Only staff and the admin can view receipts.
      </div>
    );
  }

  return (
    <section className="space-y-6">
      <header className="flex flex-wrap items-center gap-4 rounded-3xl p-5 glass-panel sm:p-7">
        <div className="flex shrink-0 items-center gap-4">
          <div className="rounded-2xl border border-orange-500/30 bg-orange-500/10 p-3 text-orange-400">
            <ReceiptText className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-black text-white">Receipts</h1>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
              Cash total
            </span>
            <span className={`text-sm ${isDarkMode ? 'font-bold text-white' : 'font-normal text-black'}`}>
              ₱{paymentTotals.cash.toLocaleString()}
            </span>
          </div>
          <div className="rounded-xl border border-sky-500/25 bg-sky-500/10 px-3 py-2">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-sky-300">
              GCash total
            </span>
            <span className={`text-sm ${isDarkMode ? 'font-bold text-white' : 'font-normal text-black'}`}>
              ₱{paymentTotals.gcash.toLocaleString()}
            </span>
          </div>
          <div className="rounded-xl border border-orange-500/25 bg-orange-500/10 px-3 py-2">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-orange-300">
              Total inflow
            </span>
            <span className={`text-sm ${isDarkMode ? 'font-bold text-white' : 'font-normal text-black'}`}>
              ₱{totalInflow.toLocaleString()}
            </span>
          </div>
        </div>
        <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">
            <div className="flex max-w-full items-center gap-1 overflow-x-auto rounded-xl border border-orange-500/20 bg-stone-950/70 p-1 text-xs">
              <Filter className="ml-1.5 h-3.5 w-3.5 shrink-0 text-orange-400" />
              {([
                ['all', 'All time'],
                ['today', 'Today'],
                ['last7', 'Last 7d'],
                ['this_month', 'This month'],
                ['custom', 'Custom'],
              ] as const).map(([filter, label]) => (
                <button
                  key={filter}
                  type="button"
                  onClick={() => handleDateFilterChange(filter)}
                  aria-pressed={dateFilter === filter}
                  className={`shrink-0 cursor-pointer rounded-lg px-2 py-1 font-medium transition ${
                    dateFilter === filter
                      ? 'bg-orange-600 text-white shadow-sm'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {dateFilter === 'custom' && (
              <div className="inline-flex max-w-full flex-wrap items-center gap-2 rounded-xl border border-orange-500/30 bg-stone-950/80 p-1.5 text-xs">
                <Calendar className="h-3.5 w-3.5 text-orange-400" />
                <input
                  type="date"
                  aria-label="Start date"
                  value={customStart}
                  onChange={(event) => {
                    setCustomStart(event.target.value);
                    setCurrentPage(1);
                  }}
                  className="dashboard-custom-date bg-transparent text-xs text-stone-200 focus:outline-none"
                />
                <span className="text-stone-500">to</span>
                <input
                  type="date"
                  aria-label="End date"
                  value={customEnd}
                  onChange={(event) => {
                    setCustomEnd(event.target.value);
                    setCurrentPage(1);
                  }}
                  className="dashboard-custom-date bg-transparent text-xs text-stone-200 focus:outline-none"
                />
              </div>
            )}
        </div>
      </header>

      {isReceiptCategoryDataLoaded && !hasSalesDataLoadError && receiptCategoryOptions.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto rounded-2xl p-3 glass-panel text-xs">
          <span className="flex shrink-0 items-center gap-1 pr-1 font-semibold text-stone-400">
            <Filter className="h-3.5 w-3.5 text-orange-400" />
            Categories:
          </span>
          <button
            type="button"
            onClick={() => {
              setSelectedCategory('all');
              setCurrentPage(1);
            }}
            aria-pressed={selectedCategory === 'all'}
            className={`shrink-0 rounded-full px-3.5 py-1.5 font-medium transition ${
              selectedCategory === 'all'
                ? 'bg-orange-600 text-white'
                : 'border border-stone-800 bg-stone-900/80 text-stone-400 hover:text-white'
            }`}
          >
            All receipts
          </button>
          {receiptCategoryOptions.map((category) => {
            const color =
              categories.find((item) => item.name.toLowerCase() === category.toLowerCase())?.color ||
              '#ea580c';
            return (
              <button
                key={category}
                type="button"
                onClick={() => {
                  setSelectedCategory(category);
                  setCurrentPage(1);
                }}
                aria-pressed={selectedCategory.toLowerCase() === category.toLowerCase()}
                className={`flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 font-medium transition ${
                  selectedCategory.toLowerCase() === category.toLowerCase()
                    ? 'bg-orange-600 text-white'
                    : 'border border-stone-800 bg-stone-900/80 text-stone-400 hover:text-white'
                }`}
              >
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: color }} />
                {category}
              </button>
            );
          })}
        </div>
      )}

      <div className="overflow-hidden rounded-3xl glass-panel">
        <div className="border-b border-stone-800 px-4 py-3 text-xs text-stone-400 sm:px-6">
          {categoryFilteredReceipts.length} {categoryFilteredReceipts.length === 1 ? 'receipt' : 'receipts'}
        </div>
        {categoryFilteredReceipts.length === 0 ? (
          <div className="p-12 text-center">
            <ReceiptText className="mx-auto h-10 w-10 text-stone-600" />
            <h2 className="mt-4 font-bold text-stone-200">
              {selectedCategory !== 'all'
                ? `No receipts found for ${selectedCategory}`
                : dateFilter === 'all'
                  ? 'No receipts yet'
                  : 'No receipts in this date range'}
            </h2>
            <p className="mt-1 text-sm text-stone-500">
              {selectedCategory !== 'all'
                ? 'Try another category or date range.'
                : dateFilter === 'all'
                ? 'Completed POS sales will appear here.'
                : `No completed POS sales found for ${
                    dateFilter === 'today'
                      ? 'today'
                      : dateFilter === 'last7'
                        ? 'the last 7 days'
                        : dateFilter === 'this_month'
                          ? 'this month'
                          : 'the selected dates'
                  }.`}
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="border-b border-orange-500/20 bg-orange-500/10">
                  <tr className="text-[11px] uppercase text-stone-400">
                    <th className="px-4 py-3">Receipt</th>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3 text-center">Total pcs</th>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3 text-right">Total</th>
                    <th className="px-4 py-3">Payment</th>
                    <th className="px-4 py-3">Date and time</th>
                    <th className="px-4 py-3 text-center">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-800 font-mono">
                  {visibleReceipts.map((order) => (
                    <tr key={order.id} className="text-stone-300 transition hover:bg-stone-800/40">
                      <td className="whitespace-nowrap px-4 py-3 font-bold text-orange-300">
                        {order.orderNumber}
                      </td>
                      <td className="px-4 py-3 font-sans text-stone-200">
                        {order.customerName || 'Walk-in Customer'}
                      </td>
                      <td className="px-4 py-3 text-center">
                        {order.items.reduce((total, item) => {
                          const quantity = Number(item.quantity);
                          return total + (Number.isFinite(quantity) && quantity > 0 ? quantity : 1);
                        }, 0)}
                      </td>
                      <td className="max-w-56 px-4 py-3 font-sans text-stone-300">
                        {hasSalesDataLoadError
                          ? 'Unavailable'
                          : !isReceiptCategoryDataLoaded
                            ? 'Loading...'
                            : categoriesByReceipt.get(order.id)?.join(', ') || '—'}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-bold text-white">
                        ₱{order.totalAmount.toLocaleString()}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 capitalize">
                        {(order.paymentMethod || 'N/A').replaceAll('_', ' ')}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {new Date(order.createdAt).toLocaleString()}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <div className="flex items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedOrder(order)}
                            className={`rounded-lg px-3 py-1.5 font-sans font-semibold transition ${
                              isDarkMode
                                ? 'border border-orange-500/30 bg-orange-500/10 text-orange-300 hover:bg-orange-500/20 hover:text-white'
                                : 'border border-orange-400/40 bg-gradient-to-r from-orange-600 to-amber-700 text-white shadow-md shadow-orange-600/20 hover:from-orange-500 hover:to-amber-600'
                            }`}
                          >
                            View receipt
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(order)}
                            aria-label={`Delete receipt ${order.orderNumber}`}
                            title="Delete receipt"
                            className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2 text-rose-300 transition hover:bg-rose-500/20 hover:text-white"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="p-4 sm:px-6">
              <Pagination
                totalItems={categoryFilteredReceipts.length}
                currentPage={currentPage}
                onPageChange={setCurrentPage}
              />
            </div>
          </>
        )}
      </div>
      <ReceiptModal order={selectedOrder} onClose={() => setSelectedOrder(null)} />
      <ConfirmDeleteModal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        title="Delete receipt?"
        message="This receipt and its linked POS sales transactions will be removed from the active database records and moved to exBIN."
        itemName={deleteTarget?.orderNumber}
        itemDetails={
          deleteTarget
            ? [
                { label: 'Customer', value: deleteTarget.customerName || 'Walk-in Customer' },
                { label: 'Total', value: `₱${deleteTarget.totalAmount.toLocaleString()}` },
              ]
            : undefined
        }
        confirmText="Delete receipt"
        isLoading={isDeleting}
      />
    </section>
  );
};
