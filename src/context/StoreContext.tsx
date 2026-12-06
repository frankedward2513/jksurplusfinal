import React, { createContext, useContext, useState, useEffect } from 'react';
import type { User } from '@supabase/supabase-js';
import {
  collection,
  doc,
  insertDoc,
  setDoc,
  updateDoc,
  onSnapshot,
  query,
  db,
  handleFirestoreError,
  OperationType,
  cleanFirestoreData,
  signInWithPopup,
  googleProvider,
  auth,
  supabase,
  localCacheKey,
} from '../lib/supabase';
import {
  UserProfile,
  UserRole,
  Bale,
  Category,
  Product,
  Supplier,
  ExpenseAccount,
  Expense,
  Order,
  OrderItem,
  CustomerSummary,
  Transaction,
  ItemStatusLog,
  TrashItem,
} from '../types';

export interface SignUpParams {
  name: string;
  email: string;
  password?: string;
  phone?: string;
  address?: string;
  provider?: 'email' | 'google';
  uid?: string;
}

export interface GoogleFastResult {
  needsDetails: boolean;
  userProfile?: UserProfile;
  googleUser?: {
    uid: string;
    email: string;
    displayName: string;
  };
}

interface StoreContextType {
  // Theme & Auth
  isDarkMode: boolean;
  toggleDarkMode: () => void;
  currentUser: UserProfile;
  customers: CustomerSummary[];
  loginAs: (email: string, password?: string) => Promise<boolean>;
  resendSignupConfirmation: (email: string) => Promise<void>;
  signupAs: (
    nameOrParams: string | SignUpParams,
    email?: string,
    password?: string,
    phone?: string,
    address?: string
  ) => Promise<'signed-in' | 'confirmation-required'>;
  loginWithGoogleFast: () => Promise<GoogleFastResult>;
  completeGoogleSignUp: (params: {
    uid: string;
    displayName: string;
    email: string;
    phone: string;
    address: string;
  }) => Promise<boolean>;
  logout: () => Promise<void>;
  
  // Data
  bales: Bale[];
  isBalesLoaded: boolean;
  hasBalesLoadError: boolean;
  categories: Category[];
  products: Product[];
  suppliers: Supplier[];
  expenseAccounts: ExpenseAccount[];
  expenses: Expense[];
  orders: Order[];
  isCategoriesLoaded: boolean;
  isProductsLoaded: boolean;
  isOrdersLoaded: boolean;
  hasSalesDataLoadError: boolean;
  transactions: Transaction[];
  itemStatusLogs: ItemStatusLog[];

  formAlert: string | null;
  formAlertType: 'success' | 'error' | 'info';
  showFormAlert: (message?: string, type?: 'success' | 'error' | 'info') => void;
  clearFormAlert: () => void;

  // Bale Management
  addBale: (bale: Omit<Bale, 'id' | 'totalSalesMade' | 'createdAt'>) => Promise<void>;
  updateBale: (id: string, updates: Partial<Bale>, notify?: boolean) => Promise<void>;
  deleteBale: (id: string) => Promise<void>;

  // Category Management
  addCategory: (cat: Omit<Category, 'id' | 'totalInStock' | 'createdAt'>) => Promise<void>;
  updateCategory: (id: string, updates: Partial<Category>) => Promise<void>;
  deleteCategory: (id: string) => Promise<void>;

  // Product Management
  addProduct: (prod: Omit<Product, 'id' | 'createdAt'>, id?: string) => Promise<boolean>;
  updateProduct: (id: string, updates: Partial<Product>, notify?: boolean) => Promise<boolean>;
  deleteProduct: (id: string) => Promise<void>;

  // Supplier Management
  addSupplier: (supp: Omit<Supplier, 'id' | 'totalBalesSourced' | 'createdAt'>) => Promise<void>;
  updateSupplier: (id: string, updates: Partial<Supplier>) => Promise<void>;
  deleteSupplier: (id: string) => Promise<void>;

  // Expense Account Management
  addExpenseAccount: (acc: Omit<ExpenseAccount, 'id' | 'totalSpent' | 'createdAt'>) => Promise<void>;
  updateExpenseAccount: (id: string, updates: Partial<ExpenseAccount>) => Promise<void>;
  deleteExpenseAccount: (id: string) => Promise<void>;

  // Expense Management
  addExpense: (exp: Omit<Expense, 'id' | 'createdAt'>) => Promise<void>;
  deleteExpense: (id: string) => Promise<void>;

  // Transactions
  addTransaction: (tx: Omit<Transaction, 'id' | 'createdAt'>) => Promise<void>;
  deleteTransaction: (id: string) => Promise<void>;
  deleteReceipt: (orderId: string) => Promise<boolean>;

  // POS
  completePosSale: (params: {
    items: { product: Product; quantity: number }[];
    date: string;
    customerName?: string;
    discount: number;
    paymentMethod: 'cash' | 'gcash';
    amountTendered: number;
  }) => Promise<Order>;

  // Inventory Status Logs (Sold, Returned, Damaged, Lost)
  logItemStatus: (params: {
    productId: string;
    productName: string;
    type: 'sold' | 'returned' | 'damaged' | 'lost';
    quantity: number;
    notes?: string;
    adjustStock?: boolean;
    notify?: boolean;
  }) => Promise<void>;
  updateItemStatusLog: (
    id: string,
    updates: Partial<ItemStatusLog>,
    options?: {
      restoreStock?: boolean;
      productId?: string;
      quantityToRestore?: number;
      notify?: boolean;
    }
  ) => Promise<void>;
  deleteItemStatusLog: (id: string, notify?: boolean) => Promise<void>;

  // exBIN
  fetchTrashItems: () => Promise<TrashItem[]>;
  restoreTrashItems: (ids: string[]) => Promise<void>;
}

function normalizeOrder(order: Order): Order {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    customerName: order.customerName || 'Walk-in Customer',
    items: Array.isArray(order.items) ? order.items : [],
    totalAmount: Number(order.totalAmount) || 0,
    status: order.status || 'completed',
    discount: Number(order.discount) || 0,
    amountTendered: order.amountTendered,
    changeAmount: order.changeAmount,
    paymentMethod: order.paymentMethod,
    createdAt: order.createdAt || new Date().toISOString(),
    updatedAt: order.updatedAt,
  };
}

const StoreContext = createContext<StoreContextType | undefined>(undefined);

export function determineRole(email: string, assignedRole?: unknown, provider?: string): UserRole {
  const normalized = email.trim().toLowerCase();
  if (provider === 'email' && normalized === 'exinadmin@gmail.com' && assignedRole === 'admin') {
    return 'owner';
  }
  if (provider === 'email' && normalized === 'exinstaff@gmail.com' && assignedRole === 'staff') {
    return 'staff';
  }
  return 'customer';
}

function isPrivilegedEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  return normalized === 'exinadmin@gmail.com' || normalized === 'exinstaff@gmail.com';
}

function generateProductBarcode(products: Product[]): string {
  const existingBarcodes = new Set(
    products.map((product) => product.barcode.trim().toLowerCase()).filter(Boolean),
  );
  let barcode = '';

  do {
    barcode = `EX-${Math.floor(100000 + Math.random() * 900000)}`;
  } while (existingBarcodes.has(barcode.toLowerCase()));

  return barcode;
}

export const StoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Theme state
  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    const saved = localStorage.getItem('exins_theme');
    return saved ? saved === 'dark' : true;
  });

  const toggleDarkMode = () => {
    setIsDarkMode((prev) => {
      const next = !prev;
      localStorage.setItem('exins_theme', next ? 'dark' : 'light');
      return next;
    });
  };

  useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.remove('light');
    } else {
      document.documentElement.classList.add('light');
    }
  }, [isDarkMode]);

  // Auth state - default to Guest so visitors can browse anonymously.
  const GUEST_USER: UserProfile = {
    uid: 'guest-visitor',
    email: '',
    displayName: 'Guest Visitor',
    role: 'guest',
    isGuest: true,
  };

  const [currentUser, setCurrentUser] = useState<UserProfile>(GUEST_USER);

  const setAuthenticatedUser = (user: User) => {
    const email = (user.email || '').trim().toLowerCase();
    if (!email) {
      setCurrentUser(GUEST_USER);
      localStorage.removeItem(localCacheKey('user'));
      return;
    }

    const metadata = user.user_metadata || {};
    const profile: UserProfile = {
      uid: user.id,
      email,
      displayName: metadata.full_name || metadata.name || email.split('@')[0],
      role: determineRole(email, user.app_metadata?.exins_role, user.app_metadata?.provider),
      phone: metadata.phone || '',
      address: metadata.address || '',
      provider: user.app_metadata?.provider === 'google' ? 'google' : 'email',
      isGuest: false,
    };
    setCurrentUser(profile);
    localStorage.setItem(localCacheKey('user'), JSON.stringify(profile));
  };

  useEffect(() => {
    const { data: authListener } = auth.onAuthStateChange((_event, session) => {
      if (session?.user) {
        setAuthenticatedUser(session.user);
      } else {
        setCurrentUser(GUEST_USER);
        localStorage.removeItem(localCacheKey('user'));
      }
    });
    return () => authListener.subscription.unsubscribe();
  }, []);

  const loginAs = async (email: string, password?: string): Promise<boolean> => {
    const normalized = email.trim().toLowerCase();
    if (!password) throw new Error('Please enter your password.');

    const { data, error } = await auth.signInWithPassword({ email: normalized, password });
    if (error) throw error;
    if (!data.user) throw new Error('Sign-in did not return a user account.');
    setAuthenticatedUser(data.user);
    return true;
  };

  const resendSignupConfirmation = async (email: string): Promise<void> => {
    const normalized = email.trim().toLowerCase();
    if (!normalized) throw new Error('Please enter your email address.');

    const { error } = await auth.resend({ type: 'signup', email: normalized });
    if (error) throw error;
  };

  const signupAs = async (
    nameOrParams: string | SignUpParams,
    emailArg?: string,
    _passwordArg?: string,
    phoneArg?: string,
    addressArg?: string
  ): Promise<'signed-in' | 'confirmation-required'> => {
    let name = '';
    let email = '';
    let phone = '';
    let address = '';
    let provider: 'email' | 'google' = 'email';
    let uid = '';
    let password = '';

    if (typeof nameOrParams === 'object') {
      name = nameOrParams.name;
      email = nameOrParams.email;
      password = nameOrParams.password || '';
      phone = nameOrParams.phone || '';
      address = nameOrParams.address || '';
      provider = nameOrParams.provider || 'email';
      uid = nameOrParams.uid || '';
    } else {
      name = nameOrParams;
      email = emailArg || '';
      password = _passwordArg || '';
      phone = phoneArg || '';
      address = addressArg || '';
    }

    const normalized = email.trim().toLowerCase();

    if (isPrivilegedEmail(normalized)) {
      throw new Error('This email is reserved for an admin or staff account. Please sign in instead.');
    }

    let authUser;
    let requiresEmailConfirmation = false;
    if (provider === 'email') {
      if (!password) throw new Error('Please enter a password.');
      const { data, error } = await auth.signUp({
        email: normalized,
        password,
        options: {
          data: {
            full_name: name.trim(),
            phone: phone.trim(),
            address: address.trim(),
          },
        },
      });
      if (error) throw error;
      if (!data.user) throw new Error('Sign-up did not return a user account.');
      authUser = data.user;
      requiresEmailConfirmation = !data.session;
    } else {
      const { data, error } = await auth.getUser();
      if (error) throw error;
      if (!data.user || data.user.id !== uid || data.user.email?.toLowerCase() !== normalized) {
        throw new Error('Google sign-in session is no longer valid. Please try again.');
      }
      const { data: updatedUser, error: updateError } = await auth.updateUser({
        data: {
          full_name: name.trim(),
          phone: phone.trim(),
          address: address.trim(),
        },
      });
      if (updateError) throw updateError;
      if (!updatedUser.user) throw new Error('Could not save your Google profile details.');
      authUser = updatedUser.user;
    }

    const customerUser: UserProfile = {
      uid: authUser.id,
      email: normalized,
      displayName: name.trim() || (normalized.includes('@') ? normalized.split('@')[0] : 'Customer'),
      phone: phone.trim(),
      address: address.trim(),
      role: 'customer',
      provider,
      isGuest: false,
      createdAt: new Date().toISOString(),
    };

    if (!requiresEmailConfirmation) {
      setCurrentUser(customerUser);
      localStorage.setItem(localCacheKey('user'), JSON.stringify(customerUser));

      try {
        await setDoc(doc(db, 'users', customerUser.uid), { ...cleanFirestoreData(customerUser), id: customerUser.uid });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `users/${customerUser.uid}`);
      }
    }

    return requiresEmailConfirmation ? 'confirmation-required' : 'signed-in';
  };

  const loginWithGoogleFast = async (): Promise<GoogleFastResult> => {
    try {
      const res = await signInWithPopup(auth, googleProvider);
      const gUser = res.user;
      const email = (gUser.email || '').trim().toLowerCase();
      const displayName = gUser.displayName || 'Customer';
      const uid = gUser.uid;

      if (isPrivilegedEmail(email)) {
        await auth.signOut();
        throw new Error('Admin and staff accounts must sign in with their email and password.');
      }

      return {
        needsDetails: true,
        googleUser: {
          uid,
          email,
          displayName,
        },
      };
    } catch (err: any) {
      console.error('Google Sign-In Error:', err);
      throw new Error(err?.message || 'Google Sign-In failed. Please try again.');
    }
  };

  const completeGoogleSignUp = async (params: {
    uid: string;
    displayName: string;
    email: string;
    phone: string;
    address: string;
  }): Promise<boolean> => {
    const result = await signupAs({
      uid: params.uid,
      name: params.displayName,
      email: params.email,
      phone: params.phone,
      address: params.address,
      provider: 'google',
    });
    return result === 'signed-in';
  };

  const logout = async () => {
    const { error } = await auth.signOut();
    if (error) throw error;
    setCurrentUser(GUEST_USER);
    localStorage.removeItem(localCacheKey('user'));
  };

  // State collections - initialized strictly empty as requested: "Don’t add initial data because im the one who will add this, no limitation to add."
  const [customers, setCustomers] = useState<CustomerSummary[]>([]);
  const [bales, setBales] = useState<Bale[]>(() => {
    const saved = localStorage.getItem(localCacheKey('bales'));
    return saved ? JSON.parse(saved) : [];
  });
  const [isBalesLoaded, setIsBalesLoaded] = useState(false);
  const [hasBalesLoadError, setHasBalesLoadError] = useState(false);

  const [categories, setCategories] = useState<Category[]>(() => {
    const saved = localStorage.getItem(localCacheKey('categories'));
    return saved ? JSON.parse(saved) : [];
  });
  const [isCategoriesLoaded, setIsCategoriesLoaded] = useState(false);

  const [products, setProducts] = useState<Product[]>(() => {
    const saved = localStorage.getItem(localCacheKey('products'));
    return saved ? JSON.parse(saved) : [];
  });
  const [isProductsLoaded, setIsProductsLoaded] = useState(false);

  const [suppliers, setSuppliers] = useState<Supplier[]>(() => {
    const saved = localStorage.getItem(localCacheKey('suppliers'));
    return saved ? JSON.parse(saved) : [];
  });

  const [expenseAccounts, setExpenseAccounts] = useState<ExpenseAccount[]>(() => {
    const saved = localStorage.getItem(localCacheKey('expense_accounts'));
    return saved ? JSON.parse(saved) : [];
  });

  const [expenses, setExpenses] = useState<Expense[]>(() => {
    const saved = localStorage.getItem(localCacheKey('expenses'));
    return saved ? JSON.parse(saved) : [];
  });

  const [orders, setOrders] = useState<Order[]>(() => {
    const saved = localStorage.getItem(localCacheKey('orders'));
    return saved ? (JSON.parse(saved) as Order[]).map(normalizeOrder) : [];
  });
  const [isOrdersLoaded, setIsOrdersLoaded] = useState(false);
  const [salesDataLoadErrors, setSalesDataLoadErrors] = useState({
    categories: false,
    products: false,
    orders: false,
  });
  const hasSalesDataLoadError = Object.values(salesDataLoadErrors).some(Boolean);

  const [transactions, setTransactions] = useState<Transaction[]>(() => {
    const saved = localStorage.getItem(localCacheKey('transactions'));
    return saved ? JSON.parse(saved) : [];
  });
  const [isTransactionsLoaded, setIsTransactionsLoaded] = useState(false);

  const [itemStatusLogs, setItemStatusLogs] = useState<ItemStatusLog[]>(() => {
    const saved = localStorage.getItem(localCacheKey('item_logs'));
    return saved ? JSON.parse(saved) : [];
  });
  const [isItemStatusLogsLoaded, setIsItemStatusLogsLoaded] = useState(false);

  const [formAlert, setFormAlert] = useState<string | null>(null);
  const [formAlertType, setFormAlertType] = useState<'success' | 'error' | 'info'>('info');
  const showFormAlert = (
    message = 'You have been successfully submitted the form!',
    type: 'success' | 'error' | 'info' = 'info',
  ) => {
    setFormAlert(message);
    setFormAlertType(type);
  };
  const clearFormAlert = () => setFormAlert(null);
  const showMutationError = (action: string, item: string, error: unknown) => {
    let detail: string;
    if (error instanceof Error) {
      detail = error.message;
    } else if (typeof error === 'object' && error !== null) {
      const errorRecord = error as Record<string, unknown>;
      detail = ['code', 'message', 'details', 'hint']
        .map((key) => errorRecord[key])
        .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
        .join(': ');
      if (!detail) detail = JSON.stringify(error);
    } else {
      detail = String(error);
    }
    showFormAlert(`Could not ${action} ${item}. ${detail}`, 'error');
  };

  const moveRecordsToTrash = async (
    records: { table_name: string; record_id: string }[],
  ): Promise<boolean> => {
    try {
      const { error } = await supabase.rpc('exins_trash_records', { p_records: records });
      if (error) throw error;
      return true;
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, 'exbin_trash');
      showFormAlert('Could not move the selected item to exBIN. Nothing was deleted.', 'error');
      return false;
    }
  };

  const fetchTrashItems = async (): Promise<TrashItem[]> => {
    if (currentUser.role !== 'owner') {
      throw new Error('Only the owner can view exBIN.');
    }
    const { data, error } = await supabase
      .from('exbin_trash')
      .select('id, table_name, record_id, record_data, deleted_at, expires_at')
      .gt('expires_at', new Date().toISOString())
      .order('expires_at', { ascending: true });
    if (error) throw error;
    return (data ?? []).map((row) => ({
      id: row.id,
      tableName: row.table_name,
      recordId: row.record_id,
      recordData: row.record_data as Record<string, unknown>,
      deletedAt: row.deleted_at,
      expiresAt: row.expires_at,
    }));
  };

  const restoreTrashItems = async (ids: string[]): Promise<void> => {
    if (currentUser.role !== 'owner') {
      throw new Error('Only the owner can restore items from exBIN.');
    }
    if (!ids.length) return;
    const { error } = await supabase.rpc('exins_restore_trash', { p_trash_ids: ids });
    if (error) throw error;
    showFormAlert('Selected records restored successfully.', 'success');
  };

  // Sync state to localStorage cache
  useEffect(() => {
    localStorage.removeItem(localCacheKey('customers'));
  }, []);
  useEffect(() => {
    localStorage.setItem(localCacheKey('bales'), JSON.stringify(bales));
  }, [bales]);
  useEffect(() => {
    localStorage.setItem(localCacheKey('categories'), JSON.stringify(categories));
  }, [categories]);
  useEffect(() => {
    localStorage.setItem(localCacheKey('products'), JSON.stringify(products));
  }, [products]);
  useEffect(() => {
    localStorage.setItem(localCacheKey('suppliers'), JSON.stringify(suppliers));
  }, [suppliers]);
  useEffect(() => {
    localStorage.setItem(localCacheKey('expense_accounts'), JSON.stringify(expenseAccounts));
  }, [expenseAccounts]);
  useEffect(() => {
    localStorage.setItem(localCacheKey('expenses'), JSON.stringify(expenses));
  }, [expenses]);
  useEffect(() => {
    localStorage.setItem(localCacheKey('orders'), JSON.stringify(orders));
  }, [orders]);
  useEffect(() => {
    localStorage.setItem(localCacheKey('transactions'), JSON.stringify(transactions));
  }, [transactions]);
  useEffect(() => {
    localStorage.setItem(localCacheKey('item_logs'), JSON.stringify(itemStatusLogs));
  }, [itemStatusLogs]);
  // Firestore real-time listeners on startup
  useEffect(() => {
    setIsBalesLoaded(false);
    setHasBalesLoadError(false);
    setIsCategoriesLoaded(false);
    setIsProductsLoaded(false);
    setIsOrdersLoaded(false);
    setIsTransactionsLoaded(false);
    setIsItemStatusLogsLoaded(false);
    setSalesDataLoadErrors({ categories: false, products: false, orders: false });

    // Listeners with graceful fallback
    const unsubBales = onSnapshot(
      query(collection(db, 'bales')),
      (snapshot) => {
        const loaded: Bale[] = [];
        snapshot.forEach((d) => loaded.push({ ...(d.data() as Bale), id: d.id }));
        setBales(loaded);
        setIsBalesLoaded(true);
        setHasBalesLoadError(false);
      },
      (error) => {
        setHasBalesLoadError(true);
        handleFirestoreError(error, OperationType.LIST, 'bales');
      }
    );

    const unsubCategories = onSnapshot(
      query(collection(db, 'categories')),
      (snapshot) => {
        const loaded: Category[] = [];
        snapshot.forEach((d) => loaded.push({ ...(d.data() as Category), id: d.id }));
        setIsCategoriesLoaded(true);
        setSalesDataLoadErrors((previous) => ({ ...previous, categories: false }));
        if (loaded.length > 0) {
          setCategories(loaded);
        } else {
          // If Firestore is empty, check if we have local categories to persist into Firestore
          const localSaved = localStorage.getItem(localCacheKey('categories'));
          if (localSaved) {
            try {
              const localCats: Category[] = JSON.parse(localSaved);
              if (localCats.length > 0) {
                setCategories(localCats);
                if (currentUser.role === 'owner') {
                  localCats.forEach((c) => {
                    setDoc(doc(db, 'categories', c.id), cleanFirestoreData(c)).catch(console.warn);
                  });
                }
                return;
              }
            } catch {
              // ignore
            }
          }
          setCategories([]);
        }
      },
      (error) => {
        setSalesDataLoadErrors((previous) => ({ ...previous, categories: true }));
        handleFirestoreError(error, OperationType.LIST, 'categories');
      }
    );

    const unsubProducts = onSnapshot(
      query(collection(db, 'products')),
      (snapshot) => {
        const loaded: Product[] = [];
        snapshot.forEach((d) => loaded.push({ ...(d.data() as Product), id: d.id }));
        setIsProductsLoaded(true);
        setSalesDataLoadErrors((previous) => ({ ...previous, products: false }));
        if (loaded.length > 0) {
          setProducts(loaded);
        } else {
          // If Firestore is empty, check if we have local products to persist into Firestore
          const localSaved = localStorage.getItem(localCacheKey('products'));
          if (localSaved) {
            try {
              const localProds: Product[] = JSON.parse(localSaved);
              if (localProds.length > 0) {
                setProducts(localProds);
                if (currentUser.role === 'owner') {
                  localProds.forEach((p) => {
                    setDoc(doc(db, 'products', p.id), cleanFirestoreData(p)).catch(console.warn);
                  });
                }
                return;
              }
            } catch {
              // ignore
            }
          }
          setProducts([]);
        }
      },
      (error) => {
        setSalesDataLoadErrors((previous) => ({ ...previous, products: true }));
        handleFirestoreError(error, OperationType.LIST, 'products');
      }
    );

    const unsubSuppliers = onSnapshot(
      query(collection(db, 'suppliers')),
      (snapshot) => {
        const loaded: Supplier[] = [];
        snapshot.forEach((d) => loaded.push({ ...(d.data() as Supplier), id: d.id }));
        setSuppliers(loaded);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'suppliers')
    );

    const unsubExpenseAcc = onSnapshot(
      query(collection(db, 'expense_accounts')),
      (snapshot) => {
        const loaded: ExpenseAccount[] = [];
        snapshot.forEach((d) => loaded.push({ ...(d.data() as ExpenseAccount), id: d.id }));
        setExpenseAccounts(loaded);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'expense_accounts')
    );

    const unsubExpenses = onSnapshot(
      query(collection(db, 'expenses')),
      (snapshot) => {
        const loaded: Expense[] = [];
        snapshot.forEach((d) => loaded.push({ ...(d.data() as Expense), id: d.id }));
        setExpenses(loaded);
        localStorage.setItem(localCacheKey('expenses'), JSON.stringify(loaded));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'expenses')
    );

    const unsubOrders = onSnapshot(
      query(collection(db, 'orders')),
      (snapshot) => {
        const loaded: Order[] = [];
        snapshot.forEach((d) => loaded.push(normalizeOrder({ ...(d.data() as Order), id: d.id })));

        if (currentUser.role !== 'owner') {
          setOrders(loaded);
          setIsOrdersLoaded(true);
          setSalesDataLoadErrors((previous) => ({ ...previous, orders: false }));
          return;
        }

        setOrders((prev) => {
          const orderMap = new Map<string, Order>();
          // 1. Existing orders in memory
          prev.forEach((o) => orderMap.set(o.id, normalizeOrder(o)));

          // 2. Existing orders in localStorage cache
          try {
            const saved = localStorage.getItem(localCacheKey('orders'));
            if (saved) {
              const localList: Order[] = JSON.parse(saved);
              localList.map(normalizeOrder).forEach((o) => {
                if (!orderMap.has(o.id)) orderMap.set(o.id, o);
              });
            }
          } catch {
            // ignore
          }

          // 3. Remote orders from Firestore (source of truth for synced docs)
          loaded.forEach((o) => orderMap.set(o.id, normalizeOrder(o)));

          const merged = Array.from(orderMap.values());
          localStorage.setItem(localCacheKey('orders'), JSON.stringify(merged));

          // If there are locally created orders not yet in Firestore, sync them now
          const missingInCloud = merged.filter((o) => !loaded.some((ld) => ld.id === o.id));
          if (missingInCloud.length > 0) {
            missingInCloud.forEach((o) => {
              setDoc(doc(db, 'orders', o.id), cleanFirestoreData(o)).catch(console.warn);
            });
          }

          return merged;
        });
        setIsOrdersLoaded(true);
        setSalesDataLoadErrors((previous) => ({ ...previous, orders: false }));
      },
      (error) => {
        setSalesDataLoadErrors((previous) => ({ ...previous, orders: true }));
        handleFirestoreError(error, OperationType.LIST, 'orders');
      }
    );

    const unsubTransactions = onSnapshot(
      query(collection(db, 'transactions')),
      (snapshot) => {
        const loaded: Transaction[] = [];
        snapshot.forEach((d) => loaded.push({ ...(d.data() as Transaction), id: d.id }));
        setTransactions(loaded);
        localStorage.setItem(localCacheKey('transactions'), JSON.stringify(loaded));
        setIsTransactionsLoaded(true);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'transactions')
    );

    const unsubCustomers =
      currentUser.role === 'owner' || currentUser.role === 'staff'
        ? onSnapshot(
            query(collection(db, 'customers')),
            (snapshot) => {
              const loaded: CustomerSummary[] = [];
              snapshot.forEach((d) => loaded.push({ ...(d.data() as CustomerSummary), id: d.id }));
              setCustomers(loaded);
            },
            (error) => handleFirestoreError(error, OperationType.LIST, 'customers')
          )
        : () => setCustomers([]);

    const unsubItemLogs = onSnapshot(
      query(collection(db, 'item_logs')),
      (snapshot) => {
        const loaded: ItemStatusLog[] = [];
        snapshot.forEach((d) => loaded.push({ ...(d.data() as ItemStatusLog), id: d.id }));
        setItemStatusLogs(loaded);
        setIsItemStatusLogsLoaded(true);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'item_logs')
    );

    return () => {
      unsubBales();
      unsubCategories();
      unsubProducts();
      unsubSuppliers();
      unsubExpenseAcc();
      unsubExpenses();
      unsubOrders();
      unsubTransactions();
      unsubCustomers();
      unsubItemLogs();
    };
  }, [currentUser.uid, currentUser.role]);

  // Update dynamic aggregates (category total in stock, expense account total spent, supplier bale count)
  useEffect(() => {
    // Sync category stock count
    setCategories((prev) =>
      prev.map((cat) => {
        const inStock = products
          .filter((p) => p.category?.toLowerCase() === cat.name?.toLowerCase())
          .reduce((sum, p) => sum + (p.availableQuantity || 0), 0);
        return inStock !== cat.totalInStock ? { ...cat, totalInStock: inStock } : cat;
      })
    );

    // Sync expense account total spent
    setExpenseAccounts((prev) =>
      prev.map((acc) => {
        const spent = expenses
          .filter((e) => e.accountId === acc.id || e.accountName === acc.name)
          .reduce((sum, e) => sum + (e.amount || 0), 0);
        return spent !== acc.totalSpent ? { ...acc, totalSpent: spent } : acc;
      })
    );

    // Sync supplier bales sourced
    setSuppliers((prev) =>
      prev.map((supp) => {
        const count = bales.filter((b) => b.supplierId === supp.id || b.supplierName === supp.name).length;
        return count !== supp.totalBalesSourced ? { ...supp, totalBalesSourced: count } : supp;
      })
    );
  }, [products, expenses, bales]);

  // Recover missing POS orders only after their source data has loaded.
  useEffect(() => {
    if (
      !isOrdersLoaded ||
      !isProductsLoaded ||
      !isTransactionsLoaded ||
      !isItemStatusLogsLoaded ||
      transactions.length === 0
    ) {
      return;
    }

    const recoverableTransactions = transactions.filter((transaction) => {
      if (transaction.flowType !== 'inflow') return false;
      if (transaction.category !== 'POS Sales' && !transaction.orderId?.startsWith('pos_')) return false;
      if (!transaction.orderId) return false;

      const existingOrder = orders.find((order) => order.id === transaction.orderId);
      return (
        !existingOrder ||
        existingOrder.items.some(
          (item) => item.productId === 'recovered' && item.name === 'Store Item',
        )
      );
    });

    recoverableTransactions.forEach(async (transaction) => {
      const orderNumMatch = transaction.description?.match(/#(EX-[0-9]+|POS-[0-9]+)/);
      if (!orderNumMatch) return;

      const orderNumber = orderNumMatch[1];
      const matchedLogs = itemStatusLogs.filter(
        (log) => log.type === 'sold' && log.notes?.includes(`#${orderNumber}`),
      );
      if (matchedLogs.length === 0) return;

      const existingOrder = orders.find((order) => order.id === transaction.orderId);
      const customerNameMatch = transaction.description?.match(/\(([^)]+)\)/);
      const customerName = customerNameMatch
        ? customerNameMatch[1]
        : existingOrder?.customerName || 'Walk-in Customer';
      const recoveredItems = matchedLogs.map((log) => {
        const product = products.find((candidate) => candidate.id === log.productId);
        return {
          productId: log.productId,
          name: log.productName || product?.name || 'Item',
          category: product?.category,
          size: product?.size || 'Free Size',
          price: Number(product?.sellingPrice) || 0,
          costPrice: Number(product?.costPrice) || 0,
          quantity: Number(log.quantity) > 0 ? Number(log.quantity) : 1,
          imageUrl: product?.imageUrl || '',
          baleCode: product?.baleCode || '',
        };
      });
      const restoredOrder: Order = {
        id: transaction.orderId!,
        orderNumber,
        customerName,
        items: recoveredItems,
        totalAmount: existingOrder?.totalAmount ?? (Number(transaction.inflow) || 0),
        status: existingOrder?.status || 'completed',
        discount: existingOrder?.discount || 0,
        amountTendered: existingOrder?.amountTendered ?? (Number(transaction.inflow) || 0),
        changeAmount: existingOrder?.changeAmount || 0,
        paymentMethod: existingOrder?.paymentMethod || transaction.paymentMethod || 'gcash',
        createdAt: existingOrder?.createdAt || transaction.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      try {
        await setDoc(doc(db, 'orders', restoredOrder.id), cleanFirestoreData(restoredOrder));
        setOrders((previous) => {
          const updated = [restoredOrder, ...previous.filter((order) => order.id !== restoredOrder.id)];
          localStorage.setItem(localCacheKey('orders'), JSON.stringify(updated));
          return updated;
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `orders/${restoredOrder.id}`);
        showMutationError('restore', 'POS order', error);
      }
    });
  }, [
    transactions,
    orders,
    itemStatusLogs,
    products,
    isOrdersLoaded,
    isProductsLoaded,
    isTransactionsLoaded,
    isItemStatusLogsLoaded,
  ]);

  // Bale Management
  const addBale = async (baleData: Omit<Bale, 'id' | 'totalSalesMade' | 'createdAt'>) => {
    const id = `bale_${Date.now()}`;
    const newBale: Bale = {
      ...baleData,
      id,
      totalSalesMade: 0,
      createdAt: new Date().toISOString(),
    };
    setBales((prev) => [newBale, ...prev]);

    try {
      await setDoc(doc(db, 'bales', id), newBale);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `bales/${id}`);
      showMutationError('add', 'bale', err);
      return;
    }
    showFormAlert('Bale added successfully.', 'success');
  };

  const updateBale = async (id: string, updates: Partial<Bale>, notify = true) => {
    setBales((prev) => prev.map((b) => (b.id === id ? { ...b, ...updates } : b)));
    try {
      await updateDoc(doc(db, 'bales', id), updates);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `bales/${id}`);
      showMutationError('update', 'bale', err);
      return;
    }
    if (notify) showFormAlert('Bale updated successfully.', 'success');
  };

  const deleteBale = async (id: string) => {
    if (!(await moveRecordsToTrash([{ table_name: 'bales', record_id: id }]))) return;
    setBales((prev) => prev.filter((b) => b.id !== id));
    showFormAlert('Bale deleted successfully and moved to exBIN.', 'success');
  };

  // Category Management
  const addCategory = async (catData: Omit<Category, 'id' | 'totalInStock' | 'createdAt'>) => {
    const id = `cat_${Date.now()}`;
    const newCat: Category = {
      ...catData,
      id,
      totalInStock: 0,
      createdAt: new Date().toISOString(),
    };
    setCategories((prev) => [newCat, ...prev]);

    try {
      await setDoc(doc(db, 'categories', id), cleanFirestoreData(newCat));
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `categories/${id}`);
      showMutationError('add', 'category', err);
      return;
    }
    showFormAlert('Category added successfully.', 'success');
  };

  const updateCategory = async (id: string, updates: Partial<Category>) => {
    setCategories((prev) => prev.map((c) => (c.id === id ? { ...c, ...updates } : c)));
    try {
      await updateDoc(doc(db, 'categories', id), cleanFirestoreData(updates));
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `categories/${id}`);
      showMutationError('update', 'category', err);
      return;
    }
    showFormAlert('Category updated successfully.', 'success');
  };

  const deleteCategory = async (id: string) => {
    if (!(await moveRecordsToTrash([{ table_name: 'categories', record_id: id }]))) return;
    setCategories((prev) => prev.filter((c) => c.id !== id));
    showFormAlert('Category deleted successfully and moved to exBIN.', 'success');
  };

  // Product Management
  const addProduct = async (
    prodData: Omit<Product, 'id' | 'createdAt'>,
    id = `prod_${Date.now()}`
  ): Promise<boolean> => {
    const newProd: Product = {
      ...prodData,
      barcode: prodData.barcode.trim() || generateProductBarcode(products),
      id,
      createdAt: new Date().toISOString(),
    };
    setProducts((prev) => [newProd, ...prev]);

    try {
      await setDoc(doc(db, 'products', id), cleanFirestoreData(newProd));
    } catch (err) {
      setProducts((prev) => prev.filter((product) => product.id !== id));
      handleFirestoreError(err, OperationType.CREATE, `products/${id}`);
      showMutationError('add', 'product', err);
      return false;
    }
    showFormAlert('Product added successfully.', 'success');
    return true;
  };

  const updateProduct = async (id: string, updates: Partial<Product>, notify = true): Promise<boolean> => {
    const previousProduct = products.find((product) => product.id === id);
    setProducts((prev) => prev.map((p) => (p.id === id ? { ...p, ...updates } : p)));
    try {
      await updateDoc(doc(db, 'products', id), cleanFirestoreData(updates));
    } catch (err) {
      if (previousProduct) {
        setProducts((prev) => prev.map((product) => (product.id === id ? previousProduct : product)));
      }
      handleFirestoreError(err, OperationType.UPDATE, `products/${id}`);
      showMutationError('update', 'product', err);
      return false;
    }
    if (notify) showFormAlert('Product updated successfully.', 'success');
    return true;
  };

  const deleteProduct = async (id: string) => {
    if (!(await moveRecordsToTrash([{ table_name: 'products', record_id: id }]))) return;
    setProducts((prev) => prev.filter((p) => p.id !== id));
    showFormAlert('Product deleted successfully and moved to exBIN.', 'success');
  };

  // Supplier Management
  const addSupplier = async (suppData: Omit<Supplier, 'id' | 'totalBalesSourced' | 'createdAt'>) => {
    const id = `supp_${Date.now()}`;
    const newSupp: Supplier = {
      ...suppData,
      id,
      totalBalesSourced: 0,
      createdAt: new Date().toISOString(),
    };
    setSuppliers((prev) => [newSupp, ...prev]);

    try {
      await setDoc(doc(db, 'suppliers', id), newSupp);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `suppliers/${id}`);
      showMutationError('add', 'supplier', err);
      return;
    }
    showFormAlert('Supplier added successfully.', 'success');
  };

  const updateSupplier = async (id: string, updates: Partial<Supplier>) => {
    setSuppliers((prev) => prev.map((s) => (s.id === id ? { ...s, ...updates } : s)));
    try {
      await updateDoc(doc(db, 'suppliers', id), updates);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `suppliers/${id}`);
      showMutationError('update', 'supplier', err);
      return;
    }
    showFormAlert('Supplier updated successfully.', 'success');
  };

  const deleteSupplier = async (id: string) => {
    if (!(await moveRecordsToTrash([{ table_name: 'suppliers', record_id: id }]))) return;
    setSuppliers((prev) => prev.filter((s) => s.id !== id));
    showFormAlert('Supplier deleted successfully and moved to exBIN.', 'success');
  };

  // Expense Account Management
  const addExpenseAccount = async (accData: Omit<ExpenseAccount, 'id' | 'totalSpent' | 'createdAt'>) => {
    const id = `acc_${Date.now()}`;
    const newAcc: ExpenseAccount = {
      ...accData,
      id,
      totalSpent: 0,
      createdAt: new Date().toISOString(),
    };
    setExpenseAccounts((prev) => [newAcc, ...prev]);

    try {
      await setDoc(doc(db, 'expense_accounts', id), newAcc);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `expense_accounts/${id}`);
      showMutationError('add', 'expense account', err);
      return;
    }
    showFormAlert('Expense account added successfully.', 'success');
  };

  const updateExpenseAccount = async (id: string, updates: Partial<ExpenseAccount>) => {
    setExpenseAccounts((prev) => prev.map((a) => (a.id === id ? { ...a, ...updates } : a)));
    try {
      await updateDoc(doc(db, 'expense_accounts', id), updates);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `expense_accounts/${id}`);
      showMutationError('update', 'expense account', err);
      return;
    }
    showFormAlert('Expense account updated successfully.', 'success');
  };

  const deleteExpenseAccount = async (id: string) => {
    if (!(await moveRecordsToTrash([{ table_name: 'expense_accounts', record_id: id }]))) return;
    setExpenseAccounts((prev) => prev.filter((a) => a.id !== id));
    showFormAlert('Expense account deleted successfully and moved to exBIN.', 'success');
  };

  // Expense Management
  const addExpense = async (expData: Omit<Expense, 'id' | 'createdAt'>) => {
    const id = `exp_${Date.now()}`;
    const newExp: Expense = {
      ...expData,
      id,
      createdAt: new Date().toISOString(),
    };
    setExpenses((prev) => [newExp, ...prev]);

    // Automatically record an outflow in Transaction History
    const txId = `tx_${Date.now()}`;
    const newTx: Transaction = {
      id: txId,
      date: expData.date || new Date().toISOString().split('T')[0],
      flowType: 'outflow',
      category: 'Disbursement',
      account: expData.accountName,
      description: expData.description || `Disbursement for ${expData.accountName}`,
      paymentMethod: expData.paymentMethod,
      inflow: 0,
      outflow: expData.amount,
      expenseId: id,
      createdAt: new Date().toISOString(),
    };
    setTransactions((prev) => [newTx, ...prev]);

    try {
      await setDoc(doc(db, 'expenses', id), newExp);
      await setDoc(doc(db, 'transactions', txId), newTx);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `expenses/${id}`);
      showMutationError('add', 'expense', err);
      return;
    }
    showFormAlert('Expense recorded successfully.', 'success');
  };

  const deleteExpense = async (id: string) => {
    const matchingTx = transactions.find(
      (t) => t.expenseId === id || (t.flowType === 'outflow' && t.account === id)
    );
    const records = [{ table_name: 'expenses', record_id: id }];
    if (matchingTx) records.push({ table_name: 'transactions', record_id: matchingTx.id });
    if (!(await moveRecordsToTrash(records))) return;

    setExpenses((prev) => prev.filter((e) => e.id !== id));
    if (matchingTx) setTransactions((prev) => prev.filter((t) => t.id !== matchingTx.id));
    showFormAlert('Expense deleted successfully and moved to exBIN.', 'success');
  };

  // Transactions
  const addTransaction = async (txData: Omit<Transaction, 'id' | 'createdAt'>) => {
    const id = `tx_${Date.now()}`;
    const newTx: Transaction = {
      ...txData,
      id,
      createdAt: new Date().toISOString(),
    };
    setTransactions((prev) => [newTx, ...prev]);

    try {
      await setDoc(doc(db, 'transactions', id), newTx);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `transactions/${id}`);
      showMutationError('add', 'transaction', err);
      return;
    }
    showFormAlert('Transaction added successfully.', 'success');
  };

  const deleteReceipt = async (orderId: string): Promise<boolean> => {
    const receipt = orders.find((order) => order.id === orderId);
    if (!receipt) {
      showFormAlert('Could not delete this receipt because it could not be found.', 'error');
      return false;
    }

    const linkedTransactions = transactions.filter(
      (transaction) =>
        transaction.orderId === receipt.id ||
        (transaction.flowType === 'inflow' &&
          (transaction.description?.includes(receipt.orderNumber) ||
            transaction.description?.includes(receipt.id))),
    );
    const records = [
      { table_name: 'orders', record_id: receipt.id },
      ...linkedTransactions.map((transaction) => ({
        table_name: 'transactions',
        record_id: transaction.id,
      })),
    ];
    if (!(await moveRecordsToTrash(records))) return false;

    setOrders((previous) => previous.filter((order) => order.id !== receipt.id));
    if (linkedTransactions.length > 0) {
      const deletedTransactionIds = new Set(linkedTransactions.map((transaction) => transaction.id));
      setTransactions((previous) => previous.filter((transaction) => !deletedTransactionIds.has(transaction.id)));
    }
    showFormAlert('Receipt and its linked sales transactions were moved to exBIN.', 'success');
    return true;
  };

  const deleteTransaction = async (id: string) => {
    const targetTx = transactions.find((t) => t.id === id);
    const linkedOrder = targetTx?.orderId
      ? orders.find((order) => order.id === targetTx.orderId)
      : targetTx?.description
        ? orders.find(
            (order) =>
              targetTx.description.includes(order.orderNumber) ||
              targetTx.description.includes(order.id),
          )
        : undefined;
    const linkedExpense = targetTx?.expenseId
      ? expenses.find((expense) => expense.id === targetTx.expenseId)
      : targetTx?.flowType === 'outflow'
        ? expenses.find(
            (expense) =>
              (targetTx.account &&
                expense.accountName === targetTx.account &&
                expense.amount === targetTx.outflow) ||
              (targetTx.description && targetTx.description.includes(expense.id)),
          )
        : undefined;
    const records = [{ table_name: 'transactions', record_id: id }];
    if (linkedOrder) records.push({ table_name: 'orders', record_id: linkedOrder.id });
    if (linkedExpense) records.push({ table_name: 'expenses', record_id: linkedExpense.id });
    if (!(await moveRecordsToTrash(records))) return;

    setTransactions((prev) => prev.filter((transaction) => transaction.id !== id));
    if (linkedOrder) setOrders((prev) => prev.filter((order) => order.id !== linkedOrder.id));
    if (linkedExpense) setExpenses((prev) => prev.filter((expense) => expense.id !== linkedExpense.id));
    showFormAlert('Transaction deleted successfully and moved to exBIN.', 'success');
  };

  // POS Sale Completion
  const completePosSale = async (params: {
    items: { product: Product; quantity: number }[];
    date: string;
    customerName?: string;
    discount: number;
    paymentMethod: 'cash' | 'gcash';
    amountTendered: number;
  }): Promise<Order> => {
    const orderItems: OrderItem[] = params.items.map(({ product, quantity }) => ({
      productId: product.id,
      name: product.name,
      category: product.category,
      size: product.size || 'Free Size',
      price: product.sellingPrice,
      costPrice: product.costPrice || 0,
      quantity,
      imageUrl: product.imageUrl,
      baleCode: product.baleCode,
    }));

    const rawTotal = params.items.reduce(
      (sum, { product, quantity }) => sum + product.sellingPrice * quantity,
      0
    );
    const totalAmount = Math.max(0, rawTotal - params.discount);
    const changeAmount = Math.max(0, params.amountTendered - totalAmount);

    const [saleYear, saleMonth, saleDay] = params.date.split('-').map(Number);
    const now = new Date();
    const saleTimestamp = new Date(
      saleYear,
      saleMonth - 1,
      saleDay,
      now.getHours(),
      now.getMinutes(),
      now.getSeconds(),
      now.getMilliseconds(),
    );
    if (
      !Number.isFinite(saleTimestamp.getTime()) ||
      saleTimestamp.getFullYear() !== saleYear ||
      saleTimestamp.getMonth() !== saleMonth - 1 ||
      saleTimestamp.getDate() !== saleDay
    ) {
      throw new Error('Enter a valid sale date.');
    }

    const id = `pos_${Date.now()}`;
    const orderNumber = `POS-${Math.floor(100000 + Math.random() * 900000)}`;

    const newOrder: Order = {
      id,
      orderNumber,
      customerName: params.customerName || 'Walk-in Customer',
      items: orderItems,
      totalAmount,
      status: 'completed',
      discount: params.discount,
      amountTendered: params.amountTendered,
      changeAmount,
      paymentMethod: params.paymentMethod,
      createdAt: saleTimestamp.toISOString(),
    };

    setOrders((prev) => [newOrder, ...prev]);

    try {
      await setDoc(doc(db, 'orders', id), cleanFirestoreData(newOrder));
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `orders/${id}`);
      showMutationError('complete', 'POS sale', err);
      throw err;
    }

    const soldQuantityByProduct = new Map<string, { product: Product; quantity: number }>();
    const salesTotalByBale = new Map<string, number>();
    params.items.forEach(({ product, quantity }) => {
      const soldProduct = soldQuantityByProduct.get(product.id);
      soldQuantityByProduct.set(product.id, {
        product,
        quantity: (soldProduct?.quantity || 0) + quantity,
      });

      if (product.baleCode) {
        salesTotalByBale.set(
          product.baleCode,
          (salesTotalByBale.get(product.baleCode) || 0) + product.sellingPrice * quantity,
        );
      }
    });

    // Keep database writes outside React state updaters so Strict Mode cannot repeat them.
    for (const { product, quantity } of soldQuantityByProduct.values()) {
      const newQty = Math.max(0, product.availableQuantity - quantity);
      await updateProduct(product.id, { availableQuantity: newQty }, false);
    }

    for (const [baleCode, itemTotal] of salesTotalByBale) {
      const bale = bales.find((entry) => entry.baleCode === baleCode);
      if (bale) {
        await updateBale(bale.id, {
          totalSalesMade: (bale.totalSalesMade || 0) + itemTotal,
        }, false);
      }
    }

    params.items.forEach(({ product, quantity }) => {
      // Log sold
      logItemStatus({
        productId: product.id,
        productName: product.name,
        type: 'sold',
        quantity,
        notes: `POS transaction #${orderNumber}`,
        adjustStock: false,
        notify: false,
      });
    });

    // Record inflow transaction in Finance
    const txId = `tx_${Date.now()}`;
    const newTx: Transaction = {
      id: txId,
      date: params.date,
      flowType: 'inflow',
      category: 'POS Sales',
      account: 'Store Counter Sales',
      description: `POS counter sale #${orderNumber} (${params.customerName || 'Walk-in'})`,
      paymentMethod: params.paymentMethod,
      inflow: totalAmount,
      outflow: 0,
      orderId: id,
      createdAt: saleTimestamp.toISOString(),
    };
    setTransactions((prev) => [newTx, ...prev]);

    try {
      await insertDoc(doc(db, 'transactions', txId), cleanFirestoreData(newTx));
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `transactions/${txId}`);
      showMutationError('complete', 'POS sale', err);
      throw err;
    }

    showFormAlert(`POS sale ${orderNumber} completed successfully.`, 'success');
    return newOrder;
  };

  // Item status logging (Sold, Returned, Damaged, Lost)
  const logItemStatus = async (params: {
    productId: string;
    productName: string;
    type: 'sold' | 'returned' | 'damaged' | 'lost';
    quantity: number;
    notes?: string;
    adjustStock?: boolean;
    notify?: boolean;
  }) => {
    const id = `log_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const newLog: ItemStatusLog = {
      id,
      productId: params.productId,
      productName: params.productName,
      type: params.type,
      quantity: params.quantity,
      date: new Date().toISOString().split('T')[0],
      notes: params.notes,
      createdAt: new Date().toISOString(),
    };

    setItemStatusLogs((prev) => [newLog, ...prev]);

    try {
      await setDoc(doc(db, 'item_logs', id), cleanFirestoreData(newLog));
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `item_logs/${id}`);
      showMutationError('add', 'inventory status log', err);
      return;
    }
    if (params.notify !== false) {
      showFormAlert(`Inventory status recorded: ${params.type} ${params.quantity} for ${params.productName}.`, 'success');
    }

    // If stock adjustment is requested
    if (params.adjustStock) {
      setProducts((prev) =>
        prev.map((p) => {
          if (p.id === params.productId) {
            let newQty = p.availableQuantity;
            if (params.type === 'returned') {
              newQty += params.quantity;
            } else if (params.type === 'damaged' || params.type === 'lost') {
              newQty = Math.max(0, newQty - params.quantity);
            }
            updateProduct(p.id, { availableQuantity: newQty }, false);
            return { ...p, availableQuantity: newQty };
          }
          return p;
        })
      );
    }
  };

  // Update Item Status Log (e.g. mark lost item as found, update notes, restore stock)
  const updateItemStatusLog = async (
    id: string,
    updates: Partial<ItemStatusLog>,
    options?: {
      restoreStock?: boolean;
      productId?: string;
      quantityToRestore?: number;
      notify?: boolean;
    }
  ) => {
    setItemStatusLogs((prev) =>
      prev.map((log) => (log.id === id ? { ...log, ...updates } : log))
    );

    try {
      await updateDoc(doc(db, 'item_logs', id), cleanFirestoreData(updates));
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `item_logs/${id}`);
      showMutationError('update', 'inventory status log', err);
      return;
    }
    if (options?.notify !== false) {
      showFormAlert('Inventory status log updated successfully.', 'success');
    }

    if (
      options?.restoreStock &&
      options?.productId &&
      options?.quantityToRestore &&
      options.quantityToRestore > 0
    ) {
      setProducts((prev) =>
        prev.map((p) => {
          if (p.id === options.productId) {
            const restored = (p.availableQuantity || 0) + options.quantityToRestore!;
            updateProduct(p.id, { availableQuantity: restored }, false);
            return { ...p, availableQuantity: restored };
          }
          return p;
        })
      );
    }
  };

  const deleteItemStatusLog = async (id: string, notify = true) => {
    if (!(await moveRecordsToTrash([{ table_name: 'item_logs', record_id: id }]))) return;
    setItemStatusLogs((prev) => prev.filter((log) => log.id !== id));
    if (notify) showFormAlert('Inventory status log deleted successfully and moved to exBIN.', 'success');
  };

  return (
    <StoreContext.Provider
      value={{
        isDarkMode,
        toggleDarkMode,
        currentUser,
        customers,
        loginAs,
        resendSignupConfirmation,
        signupAs,
        loginWithGoogleFast,
        completeGoogleSignUp,
        logout,
        bales,
        isBalesLoaded,
        hasBalesLoadError,
        categories,
        products,
        suppliers,
        expenseAccounts,
        expenses,
        orders,
        isCategoriesLoaded,
        isProductsLoaded,
        isOrdersLoaded,
        hasSalesDataLoadError,
        transactions,
        itemStatusLogs,
        formAlert,
        formAlertType,
        showFormAlert,
        clearFormAlert,
        addBale,
        updateBale,
        deleteBale,
        addCategory,
        updateCategory,
        deleteCategory,
        addProduct,
        updateProduct,
        deleteProduct,
        addSupplier,
        updateSupplier,
        deleteSupplier,
        addExpenseAccount,
        updateExpenseAccount,
        deleteExpenseAccount,
        addExpense,
        deleteExpense,
        addTransaction,
        deleteTransaction,
        deleteReceipt,
        completePosSale,
        logItemStatus,
        updateItemStatusLog,
        deleteItemStatusLog,
        fetchTrashItems,
        restoreTrashItems,
      }}
    >
      {children}
    </StoreContext.Provider>
  );
};

export const useStore = () => {
  const context = useContext(StoreContext);
  if (!context) {
    throw new Error('useStore must be used within a StoreProvider');
  }
  return context;
};
