import React, { useState, useMemo, useRef, useEffect } from 'react';
import { useStore } from '../context/StoreContext';
import { ExpenseAccount, Transaction } from '../types';
import {
  DollarSign,
  Receipt,
  History,
  Search,
  Download,
  Calendar,
  Upload,
  Edit2,
  Trash2,
  AlertTriangle,
  CheckCircle,
  RotateCcw,
  Check,
  ArrowUpDown,
  ChevronDown,
  CreditCard,
  ArrowUpRight,
  ArrowDownRight,
} from 'lucide-react';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { PAGE_SIZE, Pagination } from './Pagination';
import { addMissingPosInflows, getLocalDateKey, isDateWithinFilter } from '../utils/financialInflow';

type FinanceTransaction = Transaction & {
  isOrderFallback?: boolean;
  isBalePurchase?: boolean;
};

const BALE_PURCHASE_LIMIT = 15000;
const BALE_PURCHASE_SUMMARY_KEY = 'bale-purchase-summary';

export const FinanceManagementView: React.FC = () => {
  const {
    bales,
    isBalesLoaded,
    hasBalesLoadError,
    expenseAccounts,
    expenses,
    transactions,
    orders,
    products,
    deleteBale,
    addExpenseAccount,
    updateExpenseAccount,
    deleteExpenseAccount,
    addExpense,
    deleteTransaction,
    deleteReceipt,
    showFormAlert,
  } = useStore();
  const today = new Date();
  const [expenseFilterMonth, setExpenseFilterMonth] = useState(String(today.getMonth() + 1).padStart(2, '0'));
  const [expenseFilterYear, setExpenseFilterYear] = useState(String(today.getFullYear()));
  const selectedExpenseMonthKey =
    /^\d{4}$/.test(expenseFilterYear) && Number(expenseFilterYear) > 0
      ? `${expenseFilterYear}-${expenseFilterMonth}`
      : '';
  const formatMonth = (monthKey: string) => {
    const [year, month] = monthKey.split('-').map(Number);
    return new Date(year, month - 1, 1).toLocaleDateString(undefined, {
      month: 'long',
      year: 'numeric',
    });
  };

  // 3 Tabs: 'accounts' | 'record' | 'history'
  const [activeTab, setActiveTab] = useState<'accounts' | 'record' | 'history'>('accounts');
  const [expenseAccountPage, setExpenseAccountPage] = useState(1);
  const [expenseAccountSearch, setExpenseAccountSearch] = useState('');
  const [transactionPage, setTransactionPage] = useState(1);
  const [isAccountFormOpen, setIsAccountFormOpen] = useState(false);

  // Deletion confirmation state to prevent accidental deletes
  const [deleteTarget, setDeleteTarget] = useState<{
    type: 'transaction' | 'expense_account' | 'order_fallback' | 'bale_purchase';
    id: string;
    title: string;
    message: string;
    itemName: string;
    details?: { label: string; value: string | number }[];
  } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      if (deleteTarget.type === 'transaction') {
        await deleteTransaction(deleteTarget.id);
      } else if (deleteTarget.type === 'order_fallback') {
        await deleteReceipt(deleteTarget.id);
      } else if (deleteTarget.type === 'bale_purchase') {
        await deleteBale(deleteTarget.id);
      } else if (deleteTarget.type === 'expense_account') {
        await deleteExpenseAccount(deleteTarget.id);
      }
      setDeleteTarget(null);
    } finally {
      setIsDeleting(false);
    }
  };

  // ===================== 1. EXPENSE ACCOUNTS STATE =====================
  const [accountName, setAccountName] = useState('');
  const [monthlyBudget, setMonthlyBudget] = useState<number | ''>('');
  const [accountDesc, setAccountDesc] = useState('');
  const [accountColor, setAccountColor] = useState('#f97316');
  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const accountFormRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (editingAccountId) {
      accountFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [editingAccountId]);

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accountName.trim() || !Number.isFinite(Number(monthlyBudget)) || Number(monthlyBudget) <= 0) {
      showFormAlert('Enter an expense account name and a valid monthly budget greater than zero.');
      return;
    }

    if (editingAccountId) {
      await updateExpenseAccount(editingAccountId, {
        name: accountName.trim(),
        monthlyBudget: Number(monthlyBudget),
        description: accountDesc,
        color: accountColor,
      });
      setEditingAccountId(null);
    } else {
      await addExpenseAccount({
        name: accountName.trim(),
        monthlyBudget: Number(monthlyBudget),
        description: accountDesc,
        color: accountColor,
      });
    }

    setAccountName('');
    setMonthlyBudget('');
    setAccountDesc('');
    setAccountColor('#f97316');
    setIsAccountFormOpen(false);
  };

  const startEditAccount = (acc: ExpenseAccount) => {
    setIsAccountFormOpen(true);
    setEditingAccountId(acc.id);
    setAccountName(acc.name);
    setMonthlyBudget(acc.monthlyBudget);
    setAccountDesc(acc.description || '');
    setAccountColor(acc.color || '#f97316');
  };

  // ===================== 2. RECORD EXPENSE STATE =====================
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [disbursementAmount, setDisbursementAmount] = useState<number | ''>('');
  const [disbursementDate, setDisbursementDate] = useState(new Date().toISOString().split('T')[0]);
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'gcash' | 'bank_transfer' | 'card'>('gcash');
  const [receiptPhoto, setReceiptPhoto] = useState('');
  const [expenseDesc, setExpenseDesc] = useState('');
  const receiptInputRef = useRef<HTMLInputElement>(null);

  const resetExpenseForm = () => {
    setSelectedAccountId('');
    setDisbursementAmount('');
    setDisbursementDate(new Date().toISOString().split('T')[0]);
    setPaymentMethod('gcash');
    setReceiptPhoto('');
    setExpenseDesc('');
    if (receiptInputRef.current) receiptInputRef.current.value = '';
  };

  const handleReceiptUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setReceiptPhoto(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleSaveExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAccountId || !Number.isFinite(Number(disbursementAmount)) || Number(disbursementAmount) <= 0) {
      showFormAlert('Select an expense account and enter an amount greater than zero.');
      return;
    }

    const acc = expenseAccounts.find((a) => a.id === selectedAccountId);
    const accName = acc ? acc.name : 'General Operations';

    await addExpense({
      accountId: selectedAccountId,
      accountName: accName,
      amount: Number(disbursementAmount),
      date: disbursementDate,
      paymentMethod,
      receiptUrl: receiptPhoto || undefined,
      description: expenseDesc || `Expense disbursement for ${accName}`,
    });

    // Reset the form and switch to history to verify the saved expense.
    resetExpenseForm();
    setActiveTab('history');
  };

  // ===================== 3. TRANSACTION HISTORY STATE =====================
  const [historySearch, setHistorySearch] = useState('');
  const [flowFilter, setFlowFilter] = useState<'all' | 'inflow' | 'outflow'>('all');
  const [paymentFilter, setPaymentFilter] = useState<string>('all');
  const [datePreset, setDatePreset] = useState<'all' | 'today' | 'last7' | 'this_month' | 'custom'>('all');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');

  // Dropdown state for Transaction History (Flow, Payment Method, Date)
  const [openDropdown, setOpenDropdown] = useState<'flow' | 'payment' | 'date' | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setOpenDropdown(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenDropdown(null);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const getFlowLabel = () => {
    if (flowFilter === 'all') return 'Flow: All';
    if (flowFilter === 'inflow') return 'Flow: Inflow';
    if (flowFilter === 'outflow') return 'Flow: Outflow';
    return 'Flow';
  };

  const getPaymentLabel = () => {
    if (paymentFilter === 'all') return 'Payment: All';
    if (paymentFilter === 'cash') return 'Payment: Cash';
    if (paymentFilter === 'gcash') return 'Payment: GCash';
    if (paymentFilter === 'bank_transfer') return 'Payment: Bank Transfer';
    if (paymentFilter === 'card') return 'Payment: Card';
    return `Payment: ${paymentFilter}`;
  };

  const getDateLabel = () => {
    if (datePreset === 'all') return 'Date: All Time';
    if (datePreset === 'today') return 'Date: Today';
    if (datePreset === 'last7') return 'Date: Last 7 Days';
    if (datePreset === 'this_month') return 'Date: This Month';
    if (datePreset === 'custom') {
      if (customStart && customEnd) return `Date: ${customStart} → ${customEnd}`;
      if (customStart) return `Date: From ${customStart}`;
      if (customEnd) return `Date: Up to ${customEnd}`;
      return 'Date: Custom Range';
    }
    return 'Date';
  };

  const isAnyFilterActive =
    flowFilter !== 'all' ||
    paymentFilter !== 'all' ||
    datePreset !== 'all' ||
    historySearch.trim() !== '' ||
    customStart !== '' ||
    customEnd !== '';

  const handleResetFilters = () => {
    setFlowFilter('all');
    setPaymentFilter('all');
    setDatePreset('all');
    setHistorySearch('');
    setCustomStart('');
    setCustomEnd('');
    setOpenDropdown(null);
  };

  const financeTransactions = useMemo<FinanceTransaction[]>(() => {
    const regularTransactions = addMissingPosInflows(transactions, orders).map((transaction) =>
      transaction.id.startsWith('order_fallback_')
        ? { ...transaction, isOrderFallback: true }
        : transaction,
    );
    if (!isBalesLoaded || hasBalesLoadError) return regularTransactions;

    const balePurchaseTransactions: FinanceTransaction[] = bales.map((bale) => ({
      id: `bale_purchase_${bale.id}`,
      date: getLocalDateKey(bale.createdAt) || '',
      flowType: 'outflow',
      category: 'Bale Purchase',
      account: 'Bale Purchase',
      description: `New bale purchase: ${bale.baleName || bale.baleCode}`,
      paymentMethod: 'cash',
      inflow: 0,
      outflow: Math.max(0, Number(bale.totalPurchasePrice) || 0),
      createdAt: bale.createdAt,
      isBalePurchase: true,
    }));

    return [...regularTransactions, ...balePurchaseTransactions];
  }, [transactions, orders, bales, isBalesLoaded, hasBalesLoadError]);

  // Filtered transactions sorted current date to past date (newest on top)
  const filteredTransactions = useMemo(() => {
    const filtered = financeTransactions.filter((tx) => {
      // Flow type filter
      if (flowFilter !== 'all' && tx.flowType !== flowFilter) return false;

      // Payment method filter
      if (paymentFilter !== 'all' && tx.paymentMethod !== paymentFilter) return false;

      // Search query: checks description, account, category, payment method, order number, product code, product name
      if (historySearch.trim()) {
        const q = historySearch.toLowerCase().trim();
        let match =
          tx.description.toLowerCase().includes(q) ||
          tx.account.toLowerCase().includes(q) ||
          tx.category.toLowerCase().includes(q) ||
          tx.paymentMethod.toLowerCase().includes(q);

        // Check if related order has matching customer, order number, or items
        if (!match && tx.orderId) {
          const ord = orders.find((o) => o.id === tx.orderId);
          if (ord) {
            if (
              ord.orderNumber.toLowerCase().includes(q) ||
              ord.customerName?.toLowerCase().includes(q) ||
              (ord.items &&
                ord.items.some(
                  (it) =>
                    it.name?.toLowerCase().includes(q) ||
                    (it.baleCode && it.baleCode.toLowerCase().includes(q))
                ))
            ) {
              match = true;
            }
          }
        }

        // Check if any product code matches
        if (!match) {
          const matchedProd = products.find(
            (p) => p.barcode?.toLowerCase().includes(q) || p.name.toLowerCase().includes(q)
          );
          if (matchedProd && tx.orderId) {
            const ord = orders.find((o) => o.id === tx.orderId);
            if (ord?.items?.some((it) => it.productId === matchedProd.id)) {
              match = true;
            }
          }
        }

        if (!match) return false;
      }

      return isDateWithinFilter(tx.date || tx.createdAt, datePreset, customStart, customEnd);
    });

    // Sort descending: Current date down to past date (strictly newest on top)
    return filtered.sort((a, b) => {
      const dateA = a.date || a.createdAt.split('T')[0];
      const dateB = b.date || b.createdAt.split('T')[0];
      // Compare calendar date first (newest date first)
      if (dateB !== dateA) {
        return new Date(dateB).getTime() - new Date(dateA).getTime();
      }
      // If same calendar date, sort by full createdAt timestamp descending (newest on top)
      const createdTimeA = new Date(a.createdAt || 0).getTime();
      const createdTimeB = new Date(b.createdAt || 0).getTime();
      return createdTimeB - createdTimeA;
    });
  }, [
    financeTransactions,
    flowFilter,
    paymentFilter,
    historySearch,
    datePreset,
    customStart,
    customEnd,
    orders,
    products,
  ]);
  const filteredExpenseAccounts = useMemo(() => {
    const query = expenseAccountSearch.trim().toLocaleLowerCase();
    if (!query) return expenseAccounts;

    return expenseAccounts.filter((account) =>
      [account.name, account.description || ''].some((value) =>
        value.toLocaleLowerCase().includes(query),
      ),
    );
  }, [expenseAccounts, expenseAccountSearch]);
  const normalizedExpenseAccountSearch = expenseAccountSearch.trim().toLocaleLowerCase();
  const showBalePurchaseForSearch =
    !normalizedExpenseAccountSearch ||
    'bale purchase'.includes(normalizedExpenseAccountSearch) ||
    'new bale purchase:'.includes(normalizedExpenseAccountSearch);
  const expenseAccountPageCount = Math.max(1, Math.ceil(filteredExpenseAccounts.length / PAGE_SIZE));
  const showBalePurchaseCard =
    showBalePurchaseForSearch && expenseAccountPage >= expenseAccountPageCount;
  const selectedMonthBalePurchases = useMemo(() => {
    if (!selectedExpenseMonthKey) return [];
    return bales.filter(
      (bale) => getLocalDateKey(bale.createdAt)?.slice(0, 7) === selectedExpenseMonthKey,
    );
  }, [bales, selectedExpenseMonthKey]);
  const balePurchaseSpent = useMemo(
    () =>
      selectedMonthBalePurchases.reduce(
        (total, bale) => total + Math.max(0, Number(bale.totalPurchasePrice) || 0),
        0,
      ),
    [selectedMonthBalePurchases],
  );
  const monthlyExpenseBreakdown = useMemo(() => {
    const monthTotals = new Map<string, Map<string, { name: string; amount: number; count: number }>>();

    if (selectedExpenseMonthKey) {
      monthTotals.set(
        selectedExpenseMonthKey,
        new Map(
          expenseAccounts.map((account) => [
            account.id,
            { name: account.name, amount: 0, count: 0 },
          ]),
        ),
      );
    }

    expenses.forEach((expense) => {
      const monthKey = expense.date?.slice(0, 7);
      if (!monthKey || monthKey !== selectedExpenseMonthKey) return;

      const accountsForMonth = monthTotals.get(monthKey) || new Map();
      const account =
        expenseAccounts.find((candidate) => candidate.id === expense.accountId) ||
        expenseAccounts.find(
          (candidate) =>
            candidate.name.toLocaleLowerCase() === expense.accountName?.toLocaleLowerCase(),
        );
      const accountKey = account?.id || expense.accountId || expense.accountName || 'general-operations';
      const current = accountsForMonth.get(accountKey) || {
        name: expense.accountName || 'General Operations',
        amount: 0,
        count: 0,
      };
      current.amount += Number(expense.amount) || 0;
      current.count += 1;
      accountsForMonth.set(accountKey, current);
      monthTotals.set(monthKey, accountsForMonth);
    });

    if (selectedExpenseMonthKey) {
      const accountsForMonth = monthTotals.get(selectedExpenseMonthKey) || new Map();
      accountsForMonth.set(BALE_PURCHASE_SUMMARY_KEY, {
        name: 'Bale Purchase',
        amount: balePurchaseSpent,
        count: selectedMonthBalePurchases.length,
      });
      monthTotals.set(selectedExpenseMonthKey, accountsForMonth);
    }

    return [...monthTotals.entries()]
      .sort(([monthA], [monthB]) => monthB.localeCompare(monthA))
      .map(([month, accountTotals]) => {
        const accounts = [...accountTotals.entries()].map(([accountKey, total]) => {
          const account =
            accountKey === BALE_PURCHASE_SUMMARY_KEY
              ? undefined
              : expenseAccounts.find(
                  (candidate) =>
                    candidate.id === accountKey ||
                    (!expenseAccounts.some((item) => item.id === accountKey) &&
                      candidate.name === total.name),
                );
          const budget =
            accountKey === BALE_PURCHASE_SUMMARY_KEY
              ? BALE_PURCHASE_LIMIT
              : account?.monthlyBudget || 0;
          return {
            key: accountKey,
            ...total,
            budget,
            saved: Math.max(0, budget - total.amount),
            exceeded: Math.max(0, total.amount - budget),
          };
        });

        return {
          month,
          accounts,
          totalRecords: accounts.reduce((sum, account) => sum + account.count, 0),
          totalExpense: accounts.reduce((sum, account) => sum + account.amount, 0),
          totalSaved: accounts.reduce((sum, account) => sum + account.saved, 0),
          totalExceeded: accounts.reduce((sum, account) => sum + account.exceeded, 0),
        };
      });
  }, [
    expenses,
    expenseAccounts,
    selectedExpenseMonthKey,
    selectedMonthBalePurchases,
    balePurchaseSpent,
  ]);
  const currentMonthAccountExpenses = useMemo(() => {
    const totals = new Map<string, number>();
    expenses.forEach((expense) => {
      if (!selectedExpenseMonthKey || expense.date?.slice(0, 7) !== selectedExpenseMonthKey) return;
      const accountKey = expense.accountId || expense.accountName;
      totals.set(accountKey, (totals.get(accountKey) || 0) + (Number(expense.amount) || 0));
    });
    return totals;
  }, [expenses, selectedExpenseMonthKey]);
  const balePurchasePercent = Math.round((balePurchaseSpent / BALE_PURCHASE_LIMIT) * 100);
  const isBalePurchaseOverLimit = balePurchaseSpent > BALE_PURCHASE_LIMIT;
  const visibleExpenseAccounts = filteredExpenseAccounts.slice(
    (expenseAccountPage - 1) * PAGE_SIZE,
    expenseAccountPage * PAGE_SIZE,
  );
  const visibleTransactions = filteredTransactions.slice(
    (transactionPage - 1) * PAGE_SIZE,
    transactionPage * PAGE_SIZE,
  );

  useEffect(() => {
    setTransactionPage(1);
  }, [filteredTransactions]);

  useEffect(() => {
    setExpenseAccountPage(1);
  }, [filteredExpenseAccounts]);

  // Export to Excel / CSV
  const handleExportExcel = () => {
    if (filteredTransactions.length === 0) {
      showFormAlert('There are no transactions to export with the current filters.');
      return;
    }

    const escapeCsvText = (value: string) => {
      const safeValue = /^[\t\r ]*[=+\-@]/.test(value) ? `'${value}` : value;
      return `"${safeValue.replace(/"/g, '""')}"`;
    };
    const headers = ['Date', 'Flow Type', 'Account / Category', 'Description', 'Payment Method', 'Inflow (PHP)', 'Outflow (PHP)'];
    const rows = filteredTransactions.map((transaction) => [
      escapeCsvText(transaction.date || transaction.createdAt.split('T')[0]),
      escapeCsvText(transaction.flowType.toUpperCase()),
      escapeCsvText(transaction.account || transaction.category),
      escapeCsvText(transaction.description || ''),
      escapeCsvText(transaction.paymentMethod.toUpperCase()),
      String(Number(transaction.inflow) || 0),
      String(Number(transaction.outflow) || 0),
    ]);

    const csvContent = '\uFEFF' + [headers.map(escapeCsvText).join(','), ...rows.map((row) => row.join(','))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.setAttribute('download', `EXINS_Transactions_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  };

  return (
    <div className="finance-management-view space-y-6 animate-fade-in pb-16">
      {/* 3 Finance Navigation Buttons */}
      <div className="sticky top-16 sm:top-20 z-30 p-2 sm:p-2.5 rounded-2xl glass-panel grid grid-cols-2 lg:flex lg:flex-wrap items-center gap-2">
        <button
          onClick={() => setActiveTab('accounts')}
          className={`py-2.5 sm:py-3 px-2.5 sm:px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 sm:gap-2 transition cursor-pointer lg:flex-1 ${
            activeTab === 'accounts'
              ? 'bg-gradient-to-r from-orange-600 to-amber-700 text-white shadow-md'
              : 'text-stone-300 hover:bg-stone-800'
          }`}
        >
          <DollarSign className="w-4 h-4 text-orange-400" />
          <span>Expense Accounts</span>
          <span className="finance-count-badge px-1.5 py-0.5 rounded-full bg-stone-950/60 text-[10px] font-mono shrink-0">
            {expenseAccounts.length + 1}
          </span>
        </button>

        <button
          onClick={() => setActiveTab('record')}
          className={`py-2.5 sm:py-3 px-2.5 sm:px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 sm:gap-2 transition cursor-pointer lg:flex-1 ${
            activeTab === 'record'
              ? 'bg-gradient-to-r from-orange-600 to-amber-700 text-white shadow-md'
              : 'text-stone-300 hover:bg-stone-800'
          }`}
        >
          <Receipt className="w-4 h-4 text-orange-400" />
          <span>Record Expense</span>
          <span className="finance-count-badge px-1.5 py-0.5 rounded-full bg-stone-950/60 text-[10px] font-mono shrink-0">
            {expenses.length}
          </span>
        </button>

        <button
          onClick={() => setActiveTab('history')}
          className={`py-2.5 sm:py-3 px-2.5 sm:px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 sm:gap-2 transition cursor-pointer lg:flex-1 ${
            activeTab === 'history'
              ? 'bg-gradient-to-r from-orange-600 to-amber-700 text-white shadow-md'
              : 'text-stone-300 hover:bg-stone-800'
          }`}
        >
          <History className="w-4 h-4 text-orange-400" />
          <span>Transaction History</span>
          <span className="finance-count-badge px-1.5 py-0.5 rounded-full bg-stone-950/60 text-[10px] font-mono shrink-0">
            {filteredTransactions.length}
          </span>
        </button>
      </div>

      {/* ===================== TAB 1: EXPENSE ACCOUNTS ===================== */}
      {activeTab === 'accounts' && (
        <div className="space-y-6">
          {/* Form */}
          {isAccountFormOpen ? (
          <div ref={accountFormRef} className="p-6 rounded-3xl glass-panel space-y-4 scroll-mt-24">
            <div className="flex items-center justify-between pb-3 border-b border-orange-500/20">
              <h2 className="text-lg font-bold text-white flex items-center gap-2">
                <DollarSign className="w-5 h-5 text-orange-400" />
                <span>{editingAccountId ? 'Edit Expense Account' : 'New Expense Budget Account'}</span>
              </h2>
              {(
                <button
                  type="button"
                  onClick={() => {
                    setEditingAccountId(null);
                    setIsAccountFormOpen(false);
                  }}
                  className="text-xs text-stone-400 hover:text-white"
                >
                  Cancel
                </button>
              )}
            </div>

            <form onSubmit={handleSaveAccount} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                <div>
                  <label className="block font-medium text-stone-300 mb-1">Expense Account Name *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Novaliches Store Rent, Utilities, Packaging"
                    value={accountName}
                    onChange={(e) => setAccountName(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-stone-950 border border-orange-500/20 text-stone-100 focus:border-orange-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-medium text-stone-300 mb-1">Monthly Budget Allocation (₱) *</label>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    placeholder="15000"
                    value={monthlyBudget}
                    onChange={(e) =>
                      setMonthlyBudget(e.target.value === '' ? '' : Number(e.target.value))
                    }
                    className="w-full px-3 py-2.5 rounded-xl bg-stone-950 border border-orange-500/20 text-stone-100 font-mono focus:border-orange-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-medium text-stone-300 mb-1">Account Badge Color</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={accountColor}
                      onChange={(e) => setAccountColor(e.target.value)}
                      className="w-10 h-10 rounded-xl cursor-pointer bg-transparent border-0"
                    />
                    <input
                      type="text"
                      value={accountColor}
                      onChange={(e) => setAccountColor(e.target.value)}
                      className="flex-1 px-3 py-2 rounded-xl bg-stone-950 border border-orange-500/20 text-stone-100 font-mono text-xs focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="text-xs">
                <label className="block font-medium text-stone-300 mb-1">Description</label>
                <textarea
                  rows={2}
                  placeholder="Monthly purpose, limits, authorization rules..."
                  value={accountDesc}
                  onChange={(e) => setAccountDesc(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-stone-950 border border-orange-500/20 text-stone-100 focus:border-orange-500 focus:outline-none text-xs"
                />
              </div>

              <button
                type="submit"
                className="py-3 px-6 rounded-xl bg-gradient-to-r from-orange-600 to-amber-700 hover:from-orange-500 hover:to-amber-600 text-white font-bold text-xs shadow-md shadow-orange-600/30 transition cursor-pointer"
              >
                {editingAccountId ? 'Update Expense Account' : 'Save Expense Account'}
              </button>
            </form>
          </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setEditingAccountId(null);
                setAccountName('');
                setMonthlyBudget('');
                setAccountDesc('');
                setAccountColor('#f97316');
                setIsAccountFormOpen(true);
              }}
              className="w-full p-4 rounded-2xl glass-panel border border-orange-500/25 text-orange-300 hover:bg-stone-800/60 font-bold text-sm transition cursor-pointer"
            >
              + Add Expense Account
            </button>
          )}

          {/* KPI Cards below as requested */}
          <div className="space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-end gap-4 p-4 rounded-2xl glass-panel">
              <div className="flex-1 space-y-2">
                <h3 className="text-base font-bold text-white">Expense Budget Utilization</h3>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-stone-400" />
                  <input
                    type="search"
                    placeholder="Search expense account name or description..."
                    value={expenseAccountSearch}
                    onChange={(event) => setExpenseAccountSearch(event.target.value)}
                    aria-label="Search expense accounts by name or description"
                    className="w-full pl-9 pr-4 py-2.5 rounded-xl bg-stone-950/80 border border-orange-500/25 text-sm sm:text-xs text-stone-100 focus:outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 transition-all duration-200"
                  />
                </div>
              </div>
              <div aria-hidden="true" className="h-px w-full bg-orange-500/20 lg:h-12 lg:w-px" />
              <div className="grid w-full grid-cols-[minmax(0,1.2fr)_minmax(6rem,0.8fr)] gap-3 lg:w-[24rem] lg:shrink-0">
                <div>
                  <label htmlFor="expense-summary-month" className="block text-xs font-medium text-stone-300 mb-1">
                    Month
                  </label>
                  <select
                    id="expense-summary-month"
                    value={expenseFilterMonth}
                    onChange={(event) => setExpenseFilterMonth(event.target.value)}
                    className="w-full min-w-0 px-3 py-2.5 rounded-xl bg-stone-950 border border-orange-500/25 text-sm text-stone-100 focus:outline-none focus:border-orange-500"
                  >
                    {Array.from({ length: 12 }, (_, index) => {
                      const month = String(index + 1).padStart(2, '0');
                      return (
                        <option key={month} value={month}>
                          {new Date(2000, index, 1).toLocaleDateString(undefined, { month: 'long' })}
                        </option>
                      );
                    })}
                  </select>
                </div>
                <div>
                  <label htmlFor="expense-summary-year" className="block text-xs font-medium text-stone-300 mb-1">
                    Year
                  </label>
                  <input
                    id="expense-summary-year"
                    type="number"
                    min="1"
                    max="9999"
                    step="1"
                    inputMode="numeric"
                    placeholder="Enter year"
                    value={expenseFilterYear}
                    onChange={(event) => setExpenseFilterYear(event.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-stone-950 border border-orange-500/25 text-sm text-stone-100 focus:outline-none focus:border-orange-500"
                  />
                </div>
              </div>
            </div>
            {filteredExpenseAccounts.length === 0 && !showBalePurchaseCard ? (
              <div className="p-8 text-center rounded-3xl glass-panel text-xs text-stone-400">
                {expenseAccounts.length === 0
                  ? 'No expense accounts defined yet. Add accounts like "Store Rent", "Staff Wages", "Electricity" above!'
                  : `No expense accounts found matching "${expenseAccountSearch.trim()}".`}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                  {visibleExpenseAccounts.map((acc) => {
                    const spent =
                      currentMonthAccountExpenses.get(acc.id) ??
                      currentMonthAccountExpenses.get(acc.name) ??
                      0;
                    const limit = acc.monthlyBudget || 1;
                    const percent = Math.round((spent / limit) * 100);
                    const isExceeded = spent > limit;

                    return (
                      <div
                        key={acc.id}
                        className="p-5 rounded-2xl glass-panel glass-panel-hover flex flex-col justify-between border border-orange-500/20 space-y-4 group"
                      >
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-3">
                            <span
                              className="w-6 h-6 rounded-full shadow-md shrink-0 border border-white/20"
                              style={{ backgroundColor: acc.color || '#ea580c' }}
                            />
                            <div>
                              <h4 className="text-base font-bold text-white group-hover:text-orange-300 transition">
                                {acc.name}
                              </h4>
                              <p className="text-xs text-stone-400 line-clamp-2">
                                {acc.description || 'Monthly operational expense budget'}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-1">
                            <button
                              onClick={() => startEditAccount(acc)}
                              className="record-edit-action p-1 rounded-lg text-stone-400 hover:text-white hover:bg-stone-800"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDeleteTarget({
                                  type: 'expense_account',
                                  id: acc.id,
                                  title: 'Delete Expense Account?',
                                  message: 'Are you sure you want to delete this expense account budget? If you clicked this by accident, click Cancel to keep it.',
                                  itemName: acc.name,
                                  details: [
                                    { label: 'Monthly Budget', value: `₱${limit.toLocaleString()}` },
                                    { label: 'Current Spent', value: `₱${spent.toLocaleString()}` },
                                  ],
                                });
                              }}
                              className="record-delete-action p-1 rounded-lg text-stone-400 hover:text-red-400 hover:bg-red-500/10 cursor-pointer transition"
                              title="Delete Expense Account"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Progress Bar & Status */}
                        <div className="space-y-1.5 pt-2">
                          <div className="flex justify-between text-xs font-mono">
                            <span className="text-stone-300">Spent: ₱{spent.toLocaleString()}</span>
                            <span className="text-stone-400">Limit: ₱{limit.toLocaleString()}</span>
                          </div>

                          <div className="w-full h-2.5 rounded-full bg-stone-900 overflow-hidden border border-stone-800">
                            <div
                              className={`h-full transition-all duration-500 rounded-full ${
                                isExceeded
                                  ? 'bg-rose-500'
                                  : percent >= 80
                                  ? 'bg-amber-500'
                                  : 'bg-emerald-500'
                              }`}
                              style={{ width: `${Math.min(100, Math.max(3, percent))}%` }}
                            />
                          </div>

                          <div className="flex items-center justify-between text-[11px] pt-1">
                            <span
                              className={`font-bold flex items-center gap-1 ${
                                isExceeded
                                  ? 'text-rose-400'
                                  : percent >= 80
                                  ? 'text-amber-400'
                                  : 'text-emerald-400'
                              }`}
                            >
                              {isExceeded ? (
                                <>
                                  <AlertTriangle className="w-3.5 h-3.5" />
                                  <span>Exceeded by ₱{(spent - limit).toLocaleString()}</span>
                                </>
                              ) : (
                                <>
                                  <CheckCircle className="w-3.5 h-3.5" />
                                  <span>{percent}% of monthly budget</span>
                                </>
                              )}
                            </span>
                            <span className="font-mono text-stone-400">
                              Rem: ₱{Math.max(0, limit - spent).toLocaleString()}
                            </span>
                          </div>
                        </div>
                      </div>
                      </div>
                    );
                  })}
                  {showBalePurchaseCard && (
                    <div className="p-5 rounded-2xl glass-panel glass-panel-hover flex flex-col justify-between border border-orange-500/20 space-y-4 group">
                      <div className="space-y-2">
                        <div className="flex items-start gap-3">
                          <span
                            className="w-6 h-6 rounded-full shadow-md shrink-0 border border-white/20"
                            style={{ backgroundColor: '#d97706' }}
                          />
                          <div>
                            <h4 className="text-base font-bold text-white group-hover:text-orange-300 transition">
                              Bale Purchase
                            </h4>
                            <p className="text-xs text-stone-400 line-clamp-2">New bale purchase:</p>
                          </div>
                        </div>

                        <div className="space-y-1.5 pt-2">
                          <div className="flex justify-between gap-3 text-xs font-mono">
                            <span className="text-stone-300">
                              Spent:{' '}
                              {hasBalesLoadError
                                ? 'Unavailable'
                                : !isBalesLoaded
                                  ? 'Loading...'
                                  : `₱${balePurchaseSpent.toLocaleString()}`}
                            </span>
                            <span className="text-stone-400">Limit: ₱{BALE_PURCHASE_LIMIT.toLocaleString()}</span>
                          </div>

                          {isBalesLoaded && !hasBalesLoadError && (
                            <>
                              <div className="w-full h-2.5 rounded-full bg-stone-900 overflow-hidden border border-stone-800">
                                <div
                                  className={`h-full transition-all duration-500 rounded-full ${
                                    isBalePurchaseOverLimit
                                      ? 'bg-rose-500'
                                      : balePurchasePercent >= 80
                                        ? 'bg-amber-500'
                                        : 'bg-emerald-500'
                                  }`}
                                  style={{
                                    width: `${Math.min(100, Math.max(3, balePurchasePercent))}%`,
                                  }}
                                />
                              </div>

                              <div className="flex items-center justify-between text-[11px] pt-1">
                                <span
                                  className={`font-bold flex items-center gap-1 ${
                                    isBalePurchaseOverLimit
                                      ? 'text-rose-400'
                                      : balePurchasePercent >= 80
                                        ? 'text-amber-400'
                                        : 'text-emerald-400'
                                  }`}
                                >
                                  {isBalePurchaseOverLimit ? (
                                    <>
                                      <AlertTriangle className="w-3.5 h-3.5" />
                                      <span>
                                        Exceeded by ₱{(balePurchaseSpent - BALE_PURCHASE_LIMIT).toLocaleString()}
                                      </span>
                                    </>
                                  ) : (
                                    <>
                                      <CheckCircle className="w-3.5 h-3.5" />
                                      <span>{balePurchasePercent}% of monthly budget</span>
                                    </>
                                  )}
                                </span>
                                <span className="font-mono text-stone-400">
                                  Rem: ₱{Math.max(0, BALE_PURCHASE_LIMIT - balePurchaseSpent).toLocaleString()}
                                </span>
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
                {filteredExpenseAccounts.length > 0 && (
                  <Pagination
                    totalItems={filteredExpenseAccounts.length}
                    currentPage={expenseAccountPage}
                    onPageChange={setExpenseAccountPage}
                  />
                )}
              </>
            )}

            <section className="space-y-4 pt-4">
              <div>
                <h3 className="text-base font-bold text-white">Monthly Expense Summary</h3>
              </div>

              {hasBalesLoadError ? (
                <div role="alert" className="p-6 text-center rounded-2xl glass-panel text-xs text-rose-300">
                  Bale Management data could not be loaded, so the monthly expense summary is unavailable.
                </div>
              ) : !isBalesLoaded ? (
                <div className="p-6 text-center rounded-2xl glass-panel text-xs text-stone-400">
                  Loading Bale Management data for the monthly summary...
                </div>
              ) : monthlyExpenseBreakdown.length === 0 ? (
                <div className="p-6 text-center rounded-2xl glass-panel text-xs text-stone-400">
                  No monthly expense records yet.
                </div>
              ) : (
                monthlyExpenseBreakdown.map((month) => (
                  <div key={month.month} className="rounded-2xl glass-panel overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-orange-500/20">
                      <h4 className="font-bold text-orange-400">{formatMonth(month.month)}</h4>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-mono">
                        <span className="text-orange-300">
                          Total records: {month.totalRecords}
                        </span>
                        <span className="text-stone-300">
                          Total Expense Recorded: ₱{month.totalExpense.toLocaleString()}
                        </span>
                        <span className="text-emerald-400">
                          Saved: ₱{month.totalSaved.toLocaleString()}
                        </span>
                        <span className="text-rose-400">
                          Exceeded: ₱{month.totalExceeded.toLocaleString()}
                        </span>
                      </div>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead className="bg-stone-900 border-b border-orange-500/20">
                          <tr className="text-stone-400 uppercase text-[11px]">
                            <th className="py-3 px-3">Expense Account</th>
                            <th className="py-3 px-3 text-right">Expense (₱)</th>
                            <th className="py-3 px-3 text-right">Saved (₱)</th>
                            <th className="py-3 px-3 text-right">Exceeded (₱)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-800 font-mono">
                          {month.accounts.map((account) => (
                            <tr
                              key={`${month.month}-${account.key}`}
                              className="hover:bg-stone-800/40 transition"
                            >
                              <td className="py-3.5 px-3 font-sans font-medium text-white">
                                {account.name}
                              </td>
                              <td className="py-3.5 px-3 text-right text-stone-300">
                                ₱{account.amount.toLocaleString()}
                              </td>
                              <td className="py-3.5 px-3 text-right font-bold text-emerald-400">
                                {account.saved > 0 ? `₱${account.saved.toLocaleString()}` : '—'}
                              </td>
                              <td className="py-3.5 px-3 text-right font-bold text-rose-400">
                                {account.exceeded > 0 ? `₱${account.exceeded.toLocaleString()}` : '—'}
                              </td>
                            </tr>
                          ))}
                          <tr className="bg-stone-900/70 font-bold">
                            <td className="py-3.5 px-3 text-white">Monthly Total</td>
                            <td className="py-3.5 px-3 text-right text-stone-200">
                              ₱{month.totalExpense.toLocaleString()}
                            </td>
                            <td className="py-3.5 px-3 text-right text-emerald-400">
                              ₱{month.totalSaved.toLocaleString()}
                            </td>
                            <td className="py-3.5 px-3 text-right text-rose-400">
                              ₱{month.totalExceeded.toLocaleString()}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))
              )}
            </section>
          </div>
        </div>
      )}

      {/* ===================== TAB 2: RECORD EXPENSE ===================== */}
      {activeTab === 'record' && (
        <div className="p-6 rounded-3xl glass-panel space-y-4 max-w-2xl mx-auto">
          <div className="pb-3 border-b border-orange-500/20">
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              <Receipt className="w-5 h-5 text-orange-400" />
              <span>Record Expense Disbursement</span>
            </h2>
          </div>

          <form onSubmit={handleSaveExpense} className="space-y-4 text-xs">
            {/* Expense Account Select */}
            <div>
              <label className="block font-medium text-stone-300 mb-1">Select Expense Account *</label>
              {expenseAccounts.length === 0 ? (
                <div className="p-3 rounded-xl bg-amber-950/40 border border-orange-500/30 text-amber-200">
                  No expense accounts exist yet. Please create at least one expense account in Tab 1 first!
                </div>
              ) : (
                <select
                  required
                  value={selectedAccountId}
                  onChange={(e) => setSelectedAccountId(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-stone-950 border border-orange-500/20 text-stone-100 focus:border-orange-500 focus:outline-none"
                >
                  <option value="">Select Account Category</option>
                  {expenseAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} (Budget: ₱{a.monthlyBudget.toLocaleString()})
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* Disbursement Amount & Date */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-medium text-stone-300 mb-1">Disbursement Amount (₱) *</label>
                <input
                  type="number"
                  min="1"
                  step="0.01"
                  required
                  placeholder="3500"
                  value={disbursementAmount}
                  onChange={(e) =>
                    setDisbursementAmount(e.target.value === '' ? '' : Number(e.target.value))
                  }
                  className="w-full px-3 py-2.5 rounded-xl bg-stone-950 border border-orange-500/20 text-stone-100 font-mono focus:border-orange-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block font-medium text-stone-300 mb-1">Disbursement Date *</label>
                <input
                  type="date"
                  required
                  value={disbursementDate}
                  onChange={(e) => setDisbursementDate(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-stone-950 border border-orange-500/20 text-stone-100 focus:border-orange-500 focus:outline-none"
                />
              </div>
            </div>

            {/* Payment Method */}
            <div>
              <label className="block font-medium text-stone-300 mb-1">Payment Method *</label>
              <div className="grid grid-cols-4 gap-2">
                {(['cash', 'gcash', 'bank_transfer', 'card'] as const).map((method) => (
                  <button
                    key={method}
                    type="button"
                    onClick={() => setPaymentMethod(method)}
                    className={`py-2 px-3 rounded-xl border text-center uppercase font-bold text-[11px] transition cursor-pointer ${
                      paymentMethod === method
                        ? 'bg-orange-600 text-white border-orange-500 shadow-sm'
                        : 'bg-stone-950 border-stone-800 text-stone-400 hover:text-white'
                    }`}
                  >
                    {method.replace('_', ' ')}
                  </button>
                ))}
              </div>
            </div>

            {/* File Upload for Receipt */}
            <div>
              <label className="block font-medium text-stone-300 mb-1">File Upload for Receipt</label>
              <div className="flex items-center gap-3">
                <label className="flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border border-dashed border-orange-500/40 hover:border-orange-500 bg-stone-950 text-stone-300 cursor-pointer transition">
                  <Upload className="w-4 h-4 text-orange-400" />
                  <span>{receiptPhoto ? 'Change Receipt Photo' : 'Upload Receipt Photo'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleReceiptUpload}
                    ref={receiptInputRef}
                    className="hidden"
                  />
                </label>
                {receiptPhoto && (
                  <img
                    src={receiptPhoto}
                    alt="Receipt preview"
                    className="w-12 h-12 rounded-xl object-cover border border-orange-500/40"
                  />
                )}
              </div>
            </div>

            {/* Description */}
            <div>
              <label className="block font-medium text-stone-300 mb-1">Description / Purpose</label>
              <textarea
                rows={2}
                placeholder="Specific breakdown (e.g. Meralco bill #49281, packaging tapes, courier deposit)..."
                value={expenseDesc}
                onChange={(e) => setExpenseDesc(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-stone-950 border border-orange-500/20 text-stone-100 focus:border-orange-500 focus:outline-none text-xs"
              />
            </div>

            <div className="flex flex-col-reverse sm:flex-row gap-3">
              <button
                type="button"
                onClick={resetExpenseForm}
                className="w-full sm:w-auto py-3.5 px-6 rounded-xl bg-stone-800 hover:bg-stone-700 text-stone-200 font-bold text-sm transition cursor-pointer"
              >
                Reset
              </button>
              <button
                type="submit"
                disabled={expenseAccounts.length === 0}
                className="w-full sm:flex-1 py-3.5 px-6 rounded-xl bg-gradient-to-r from-orange-600 to-amber-700 hover:from-orange-500 hover:to-amber-600 text-white font-bold text-sm shadow-md shadow-orange-600/30 transition cursor-pointer disabled:opacity-50"
              >
                Record & Disburse Expense
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ===================== TAB 3: TRANSACTION HISTORY ===================== */}
      {activeTab === 'history' && (
        <div className="space-y-6">
          {/* Filters Bar & Export Button */}
          <div className="p-5 rounded-3xl glass-panel space-y-3 relative z-30">
            <div className="flex items-stretch">
              {/* Search input */}
              <div className="relative flex-1">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-stone-400" />
                <input
                  type="text"
                  placeholder="Search code, product name, order #, description, or payment method..."
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-stone-950 border border-orange-500/20 text-xs text-stone-100 focus:outline-none focus:border-orange-500"
                />
                {historySearch && (
                  <button
                    type="button"
                    onClick={() => setHistorySearch('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-white text-xs cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            <div
              ref={dropdownRef}
              className="flex flex-wrap items-center justify-between gap-2.5 text-xs relative z-30"
            >
              <div className="flex flex-wrap items-center gap-2">
              {/* Flow dropdown button */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setOpenDropdown(openDropdown === 'flow' ? null : 'flow')}
                  className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 border transition cursor-pointer ${
                    flowFilter === 'inflow'
                      ? 'bg-emerald-950/50 text-emerald-300 border-emerald-500/60 shadow-sm'
                      : flowFilter === 'outflow'
                      ? 'bg-rose-950/50 text-rose-300 border-rose-500/60 shadow-sm'
                      : openDropdown === 'flow'
                      ? 'bg-stone-900 text-white border-orange-500'
                      : 'bg-stone-950 hover:bg-stone-900 text-stone-200 hover:text-white border-stone-800'
                  }`}
                >
                  <ArrowUpDown
                    className={`w-3.5 h-3.5 ${
                      flowFilter === 'inflow'
                        ? 'text-emerald-400'
                        : flowFilter === 'outflow'
                        ? 'text-rose-400'
                        : 'text-orange-400'
                    }`}
                  />
                  <span>{getFlowLabel()}</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-stone-400 transition-transform duration-200 ${
                      openDropdown === 'flow' ? 'rotate-180 text-orange-400' : ''
                    }`}
                  />
                </button>

                {/* Flow Dropdown Menu */}
                {openDropdown === 'flow' && (
                  <div className="absolute left-0 top-full mt-1.5 w-56 rounded-2xl bg-stone-900 border border-stone-700 shadow-2xl p-1.5 z-50 space-y-1">
                    <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-stone-400">
                      Cash Flow Type
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setFlowFilter('all');
                        setOpenDropdown(null);
                      }}
                      className={`w-full text-left px-3 py-2 rounded-xl text-xs flex items-center justify-between transition cursor-pointer ${
                        flowFilter === 'all'
                          ? 'bg-orange-500/20 text-orange-300 font-bold border border-orange-500/30'
                          : 'text-stone-300 hover:bg-stone-800 hover:text-white'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <ArrowUpDown className="w-3.5 h-3.5 text-orange-400" />
                        <span>All Flows</span>
                      </div>
                      {flowFilter === 'all' && <Check className="w-4 h-4 text-orange-400" />}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setFlowFilter('inflow');
                        setOpenDropdown(null);
                      }}
                      className={`w-full text-left px-3 py-2 rounded-xl text-xs flex items-center justify-between transition cursor-pointer ${
                        flowFilter === 'inflow'
                          ? 'bg-emerald-500/20 text-emerald-300 font-bold border border-emerald-500/30'
                          : 'text-stone-300 hover:bg-stone-800 hover:text-white'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <ArrowUpRight className="w-3.5 h-3.5 text-emerald-400" />
                        <div>
                          <div>Inflow (Money In)</div>
                          <div className="text-[10px] text-stone-400 font-normal">Sales receipts and money received</div>
                        </div>
                      </div>
                      {flowFilter === 'inflow' && <Check className="w-4 h-4 text-emerald-400" />}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setFlowFilter('outflow');
                        setOpenDropdown(null);
                      }}
                      className={`w-full text-left px-3 py-2 rounded-xl text-xs flex items-center justify-between transition cursor-pointer ${
                        flowFilter === 'outflow'
                          ? 'bg-rose-500/20 text-rose-300 font-bold border border-rose-500/30'
                          : 'text-stone-300 hover:bg-stone-800 hover:text-white'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <ArrowDownRight className="w-3.5 h-3.5 text-rose-400" />
                        <div>
                          <div>Outflow (Money Out)</div>
                          <div className="text-[10px] text-stone-400 font-normal">Expenses, disbursements</div>
                        </div>
                      </div>
                      {flowFilter === 'outflow' && <Check className="w-4 h-4 text-rose-400" />}
                    </button>
                  </div>
                )}
              </div>

              {/* Payment method dropdown button */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setOpenDropdown(openDropdown === 'payment' ? null : 'payment')}
                  className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 border transition cursor-pointer ${
                    paymentFilter !== 'all'
                      ? 'bg-orange-950/50 text-orange-300 border-orange-500/60 shadow-sm'
                      : openDropdown === 'payment'
                      ? 'bg-stone-900 text-white border-orange-500'
                      : 'bg-stone-950 hover:bg-stone-900 text-stone-200 hover:text-white border-stone-800'
                  }`}
                >
                  <CreditCard className="w-3.5 h-3.5 text-orange-400" />
                  <span>{getPaymentLabel()}</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-stone-400 transition-transform duration-200 ${
                      openDropdown === 'payment' ? 'rotate-180 text-orange-400' : ''
                    }`}
                  />
                </button>

                {/* Payment Dropdown Menu */}
                {openDropdown === 'payment' && (
                  <div className="absolute left-0 top-full mt-1.5 w-52 rounded-2xl bg-stone-900 border border-stone-700 shadow-2xl p-1.5 z-50 space-y-1">
                    <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-stone-400">
                      Payment Method
                    </div>
                    {[
                      { id: 'all', label: 'All Payment Methods' },
                      { id: 'cash', label: 'Cash' },
                      { id: 'gcash', label: 'GCash' },
                      { id: 'bank_transfer', label: 'Bank Transfer' },
                      { id: 'card', label: 'Debit / Credit Card' },
                    ].map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setPaymentFilter(item.id);
                          setOpenDropdown(null);
                        }}
                        className={`w-full text-left px-3 py-2 rounded-xl text-xs flex items-center justify-between transition cursor-pointer ${
                          paymentFilter === item.id
                            ? 'bg-orange-500/20 text-orange-300 font-bold border border-orange-500/30'
                            : 'text-stone-300 hover:bg-stone-800 hover:text-white'
                        }`}
                      >
                        <span>{item.label}</span>
                        {paymentFilter === item.id && <Check className="w-4 h-4 text-orange-400" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* 4. DATE DROPDOWN BUTTON */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setOpenDropdown(openDropdown === 'date' ? null : 'date')}
                  className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 border transition cursor-pointer ${
                    datePreset !== 'all'
                      ? 'bg-amber-950/50 text-amber-300 border-amber-500/60 shadow-sm'
                      : openDropdown === 'date'
                      ? 'bg-stone-900 text-white border-orange-500'
                      : 'bg-stone-950 hover:bg-stone-900 text-stone-200 hover:text-white border-stone-800'
                  }`}
                >
                  <Calendar className="w-3.5 h-3.5 text-orange-400" />
                  <span>{getDateLabel()}</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-stone-400 transition-transform duration-200 ${
                      openDropdown === 'date' ? 'rotate-180 text-orange-400' : ''
                    }`}
                  />
                </button>

                {/* Date Dropdown Menu */}
                {openDropdown === 'date' && (
                  <div className="absolute left-0 sm:left-auto sm:right-0 top-full mt-1.5 w-72 rounded-2xl bg-stone-900 border border-stone-700 shadow-2xl p-2.5 z-50 space-y-2">
                    <div className="px-1 text-[10px] font-bold uppercase tracking-wider text-stone-400">
                      Date Range Presets
                    </div>
                    <div className="space-y-1">
                      {[
                        { id: 'all', label: 'All Time' },
                        { id: 'today', label: 'Today (Current Day)' },
                        { id: 'last7', label: 'Last 7 Days' },
                        { id: 'this_month', label: 'This Month' },
                        { id: 'custom', label: 'Custom Date Range...' },
                      ].map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setDatePreset(item.id as any);
                            if (item.id !== 'custom') {
                              setOpenDropdown(null);
                            }
                          }}
                          className={`w-full text-left px-3 py-1.5 rounded-xl text-xs flex items-center justify-between transition cursor-pointer ${
                            datePreset === item.id
                              ? 'bg-orange-500/20 text-orange-300 font-bold border border-orange-500/30'
                              : 'text-stone-300 hover:bg-stone-800 hover:text-white'
                          }`}
                        >
                          <span>{item.label}</span>
                          {datePreset === item.id && <Check className="w-4 h-4 text-orange-400" />}
                        </button>
                      ))}
                    </div>

                    {/* Custom Range Inputs (displayed when custom preset is selected) */}
                    {datePreset === 'custom' && (
                      <div className="pt-2 mt-1 border-t border-stone-800 space-y-2 bg-stone-950/70 p-2.5 rounded-xl border border-stone-800">
                        <div className="text-[11px] font-semibold text-stone-300 flex items-center justify-between">
                          <span>Specify Range</span>
                          {(customStart || customEnd) && (
                            <button
                              type="button"
                              onClick={() => {
                                setCustomStart('');
                                setCustomEnd('');
                              }}
                              className="text-[10px] text-rose-400 hover:underline cursor-pointer"
                            >
                              Clear
                            </button>
                          )}
                        </div>
                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div>
                            <label className="block text-[10px] text-stone-400 mb-0.5">From</label>
                            <input
                              type="date"
                              value={customStart}
                              onChange={(e) => setCustomStart(e.target.value)}
                              className="w-full bg-stone-900 border border-stone-700 rounded-lg px-2 py-1 text-stone-100 focus:outline-none focus:border-orange-500 text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-stone-400 mb-0.5">To</label>
                            <input
                              type="date"
                              value={customEnd}
                              onChange={(e) => setCustomEnd(e.target.value)}
                              className="w-full bg-stone-900 border border-stone-700 rounded-lg px-2 py-1 text-stone-100 focus:outline-none focus:border-orange-500 text-xs"
                            />
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setOpenDropdown(null)}
                          className="w-full mt-1 py-1.5 bg-orange-600 hover:bg-orange-500 text-white font-bold rounded-lg text-xs transition cursor-pointer text-center"
                        >
                          Apply Range
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Reset Filters Button if any filter is active */}
              {isAnyFilterActive && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="px-2.5 py-2 rounded-xl text-xs font-semibold text-stone-400 hover:text-white bg-stone-900 hover:bg-stone-800 border border-stone-800 flex items-center gap-1.5 transition cursor-pointer"
                  title="Reset all active filters"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-stone-400" />
                  <span>Reset</span>
                </button>
              )}
              </div>
              <button
                type="button"
                onClick={handleExportExcel}
                className="ml-auto py-2.5 px-4 rounded-xl bg-stone-900 hover:bg-stone-800 text-stone-200 hover:text-white border border-orange-500/30 font-semibold text-xs flex items-center justify-center gap-2 transition cursor-pointer shrink-0"
              >
                <Download className="w-4 h-4 text-orange-400" />
                <span>Export CSV</span>
              </button>
            </div>
          </div>

          {/* Financial transactions, paginated newest to oldest */}
          <div className="p-4 sm:p-6 rounded-3xl glass-panel space-y-3.5 relative z-10">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-orange-500/20">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2 flex-wrap">
                  <span>Financial Transactions Ledger</span>
                </h3>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-mono text-orange-400 bg-stone-950 px-3 py-1.5 rounded-xl border border-orange-500/20">
                  {filteredTransactions.length} Transactions
                </span>
              </div>
            </div>

            {hasBalesLoadError ? (
              <p role="alert" className="text-center text-xs text-rose-300">
                Bale Management purchases could not be loaded, so Bale Purchase transactions are unavailable.
              </p>
            ) : !isBalesLoaded ? (
              <p className="text-center text-xs text-stone-400">
                Loading Bale Management purchases...
              </p>
            ) : null}

            {filteredTransactions.length === 0 ? (
              <p className="text-center py-10 text-xs text-stone-400">
                No financial transactions recorded for this filter. POS sales, expense disbursements, and bale purchases will appear here.
              </p>
            ) : (
              <>
                {/* Mobile touch cards */}
                <div className="block md:hidden space-y-2.5 pr-1">
                  {visibleTransactions.map((tx) => (
                    <div
                      key={tx.id}
                      className="p-3.5 rounded-2xl bg-stone-950/70 border border-stone-800 space-y-2"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-stone-400 font-mono text-[11px]">
                          {tx.date || tx.createdAt.split('T')[0]}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                            tx.flowType === 'inflow'
                              ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                              : 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                          }`}
                        >
                          {tx.flowType}
                        </span>
                      </div>

                      <div>
                        <p className="font-semibold text-white text-xs">{tx.account || tx.category}</p>
                        <p className="text-[11px] text-stone-400 truncate mt-0.5">{tx.description}</p>
                      </div>

                      <div className="flex items-center justify-between pt-1.5 border-t border-stone-800/80 text-xs">
                        <span className="text-[11px] text-stone-400 uppercase font-mono">
                          {tx.paymentMethod.replace('_', ' ')}
                        </span>
                        <div className="flex items-center gap-2">
                          <span
                            className={`font-mono font-bold text-sm ${
                              tx.flowType === 'inflow' ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {tx.flowType === 'inflow'
                              ? `+₱${(tx.inflow || 0).toLocaleString()}`
                              : `-₱${(tx.outflow || 0).toLocaleString()}`}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              if (tx.isOrderFallback && tx.orderId) {
                                setDeleteTarget({
                                  type: 'order_fallback',
                                  id: tx.orderId,
                                  title: 'Delete POS Sale Transaction?',
                                  message: 'This POS sale and its generated financial transaction record will be moved to exBIN.',
                                  itemName: tx.description,
                                  details: [
                                    { label: 'Date', value: tx.date || tx.createdAt.split('T')[0] },
                                    { label: 'Amount', value: `₱${(tx.inflow || 0).toLocaleString()}` },
                                    { label: 'Payment Method', value: tx.paymentMethod.replace('_', ' ').toUpperCase() },
                                  ],
                                });
                              } else if (tx.isBalePurchase) {
                                setDeleteTarget({
                                  type: 'bale_purchase',
                                  id: tx.id.replace('bale_purchase_', ''),
                                  title: 'Delete Bale Purchase Transaction?',
                                  message: 'This bale purchase and its financial transaction record will be moved to exBIN.',
                                  itemName: tx.description,
                                  details: [
                                    { label: 'Date', value: tx.date || tx.createdAt.split('T')[0] },
                                    { label: 'Amount', value: `₱${(tx.outflow || 0).toLocaleString()}` },
                                  ],
                                });
                              } else {
                                setDeleteTarget({
                                  type: 'transaction',
                                  id: tx.id,
                                  title: 'Delete Financial Transaction?',
                                  message: 'Are you sure you want to delete this transaction record? If you clicked this by accident, click Cancel to keep it.',
                                  itemName: `${tx.flowType.toUpperCase()}: ${tx.account || tx.category}`,
                                  details: [
                                    { label: 'Date', value: tx.date || tx.createdAt.split('T')[0] },
                                    { label: 'Amount', value: `₱${((tx.inflow || 0) + (tx.outflow || 0)).toLocaleString()}` },
                                    { label: 'Payment Method', value: tx.paymentMethod.replace('_', ' ').toUpperCase() },
                                    { label: 'Description', value: tx.description || 'N/A' },
                                  ],
                                });
                              }
                            }}
                            className="record-delete-action p-1 rounded-lg text-stone-500 hover:text-red-400 hover:bg-red-500/10 transition cursor-pointer"
                            title="Delete Transaction"
                            aria-label={`Delete transaction ${tx.description}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop full table */}
                <div className="hidden md:block overflow-x-auto rounded-2xl border border-stone-800">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="sticky top-0 z-10 bg-stone-900 border-b border-orange-500/20 shadow-sm backdrop-blur-md">
                      <tr className="text-stone-400 uppercase text-[11px]">
                        <th className="py-3 px-3">Date</th>
                        <th className="py-3 px-3">Flow Type</th>
                        <th className="py-3 px-3">Account / Category</th>
                        <th className="py-3 px-3">Description</th>
                        <th className="py-3 px-3">Payment Method</th>
                        <th className="py-3 px-3 text-right">Inflow (₱)</th>
                        <th className="py-3 px-3 text-right">Outflow (₱)</th>
                        <th className="py-3 px-3 text-center">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-800 font-mono">
                      {visibleTransactions.map((tx) => (
                        <tr key={tx.id} className="hover:bg-stone-800/40 transition">
                          <td className="py-3.5 px-3 text-stone-300">
                            {tx.date || tx.createdAt.split('T')[0]}
                          </td>
                          <td className="py-3.5 px-3 font-sans">
                            <span
                              className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                                tx.flowType === 'inflow'
                                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                                  : 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                              }`}
                            >
                              {tx.flowType}
                            </span>
                          </td>
                          <td className="py-3.5 px-3 font-sans font-medium text-white">
                            {tx.account || tx.category}
                          </td>
                          <td className="py-3.5 px-3 font-sans text-stone-400 max-w-xs truncate">
                            {tx.description}
                          </td>
                          <td className="py-3.5 px-3 uppercase text-stone-300">
                            {tx.paymentMethod.replace('_', ' ')}
                          </td>
                          <td className="py-3.5 px-3 text-right font-bold text-emerald-400">
                            {tx.inflow ? `₱${tx.inflow.toLocaleString()}` : '—'}
                          </td>
                          <td className="py-3.5 px-3 text-right font-bold text-rose-400">
                            {tx.outflow ? `₱${tx.outflow.toLocaleString()}` : '—'}
                          </td>
                          <td className="py-3.5 px-3 text-center">
                            <button
                              type="button"
                              onClick={() => {
                                if (tx.isOrderFallback && tx.orderId) {
                                  setDeleteTarget({
                                    type: 'order_fallback',
                                    id: tx.orderId,
                                    title: 'Delete POS Sale Transaction?',
                                    message: 'This POS sale and its generated financial transaction record will be moved to exBIN.',
                                    itemName: tx.description,
                                    details: [
                                      { label: 'Date', value: tx.date || tx.createdAt.split('T')[0] },
                                      { label: 'Amount', value: `₱${(tx.inflow || 0).toLocaleString()}` },
                                      { label: 'Payment Method', value: tx.paymentMethod.replace('_', ' ').toUpperCase() },
                                    ],
                                  });
                                } else if (tx.isBalePurchase) {
                                  setDeleteTarget({
                                    type: 'bale_purchase',
                                    id: tx.id.replace('bale_purchase_', ''),
                                    title: 'Delete Bale Purchase Transaction?',
                                    message: 'This bale purchase and its financial transaction record will be moved to exBIN.',
                                    itemName: tx.description,
                                    details: [
                                      { label: 'Date', value: tx.date || tx.createdAt.split('T')[0] },
                                      { label: 'Amount', value: `₱${(tx.outflow || 0).toLocaleString()}` },
                                    ],
                                  });
                                } else {
                                  setDeleteTarget({
                                    type: 'transaction',
                                    id: tx.id,
                                    title: 'Delete Financial Transaction?',
                                    message: 'Are you sure you want to delete this transaction record? If you clicked this by accident, click Cancel to keep it.',
                                    itemName: `${tx.flowType.toUpperCase()}: ${tx.account || tx.category}`,
                                    details: [
                                      { label: 'Date', value: tx.date || tx.createdAt.split('T')[0] },
                                      { label: 'Amount', value: `₱${((tx.inflow || 0) + (tx.outflow || 0)).toLocaleString()}` },
                                      { label: 'Payment Method', value: tx.paymentMethod.replace('_', ' ').toUpperCase() },
                                      { label: 'Description', value: tx.description || 'N/A' },
                                    ],
                                  });
                                }
                              }}
                              className="record-delete-action p-1.5 rounded-lg text-stone-400 hover:text-red-400 hover:bg-red-500/10 transition cursor-pointer"
                              title="Delete Transaction"
                              aria-label={`Delete transaction ${tx.description}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pagination
                  totalItems={filteredTransactions.length}
                  currentPage={transactionPage}
                  onPageChange={setTransactionPage}
                />
              </>
            )}
          </div>
        </div>
      )}

      {/* Confirmation Modal to prevent accidental deletions */}
      <ConfirmDeleteModal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        title={deleteTarget?.title || 'Are you sure you want to delete?'}
        message={deleteTarget?.message || 'If you clicked this by accident, click Cancel to keep it. This action cannot be undone.'}
        itemName={deleteTarget?.itemName}
        itemDetails={deleteTarget?.details}
        isLoading={isDeleting}
      />
    </div>
  );
};
