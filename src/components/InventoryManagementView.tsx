import React, { useState, useMemo, useEffect } from 'react';
import { useStore } from '../context/StoreContext';
import { Bale, Category, Product, Supplier } from '../types';
import {
  Boxes,
  Layers,
  ShoppingBag,
  Truck,
  Search,
  Edit2,
  Trash2,
  Upload, 
  HelpCircle,
  Eye,
  X,
} from 'lucide-react';
import { LogItemStatusModal } from './LogItemStatusModal';
import { ViewProductLostModal } from './ViewProductLostModal';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { PAGE_SIZE, Pagination } from './Pagination';
import { formatContactNumber, isValidContactNumber, isValidEmail } from '../utils/validation';
import { supabase } from '../lib/supabase';

const PRODUCT_IMAGE_BUCKET = 'exins-product-images';
const MAX_PRODUCT_IMAGES = 10;
const MAX_PRODUCT_IMAGE_SIZE = 5 * 1024 * 1024;
const PRODUCT_IMAGE_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
};

function getProductImageUrls(product: Product): string[] {
  const imageUrls = product.imageUrls?.filter((url) => url.trim().length > 0) || [];
  return imageUrls.length > 0 ? imageUrls : product.imageUrl ? [product.imageUrl] : [];
}

function getProductImageStoragePath(imageUrl: string): string | null {
  const objectUrlMarker = `/storage/v1/object/public/${PRODUCT_IMAGE_BUCKET}/`;
  try {
    const pathname = new URL(imageUrl).pathname;
    const markerIndex = pathname.indexOf(objectUrlMarker);
    return markerIndex < 0
      ? null
      : decodeURIComponent(pathname.slice(markerIndex + objectUrlMarker.length));
  } catch {
    return null;
  }
}

async function uploadProductImageFiles(
  productId: string,
  files: File[],
): Promise<{ urls: string[]; paths: string[] }> {
  const storage = supabase.storage.from(PRODUCT_IMAGE_BUCKET);
  const urls: string[] = [];
  const paths: string[] = [];

  try {
    for (const file of files) {
      const extension = PRODUCT_IMAGE_EXTENSIONS[file.type];
      if (!extension) throw new Error(`Unsupported image format: ${file.name}`);

      const path = `${productId}/${crypto.randomUUID()}.${extension}`;
      const { error } = await storage.upload(path, file, {
        cacheControl: '3600',
        contentType: file.type,
        upsert: false,
      });
      if (error) throw error;

      paths.push(path);
      urls.push(storage.getPublicUrl(path).data.publicUrl);
    }
  } catch (error) {
    if (paths.length > 0) {
      const { error: cleanupError } = await storage.remove(paths);
      if (cleanupError) {
        const uploadError = error instanceof Error ? error.message : String(error);
        throw new Error(`${uploadError} Also failed to remove partially uploaded photos: ${cleanupError.message}`);
      }
    }
    throw error;
  }

  return { urls, paths };
}

export const InventoryManagementView: React.FC = () => {
  const {
    bales,
    orders,
    isOrdersLoaded,
    categories,
    products,
    suppliers,
    itemStatusLogs,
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
    showFormAlert,
  } = useStore();

  const [isLogModalOpen, setIsLogModalOpen] = useState(false);
  const [isViewLostModalOpen, setIsViewLostModalOpen] = useState(false);

  // Deletion confirmation state to prevent accidental deletes
  const [deleteTarget, setDeleteTarget] = useState<{
    type: 'supplier' | 'category' | 'bale' | 'product';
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
      if (deleteTarget.type === 'supplier') {
        await deleteSupplier(deleteTarget.id);
      } else if (deleteTarget.type === 'category') {
        await deleteCategory(deleteTarget.id);
      } else if (deleteTarget.type === 'bale') {
        await deleteBale(deleteTarget.id);
      } else if (deleteTarget.type === 'product') {
        await deleteProduct(deleteTarget.id);
      }
      setDeleteTarget(null);
    } finally {
      setIsDeleting(false);
    }
  };

  // 4 Tabs arranged: Bale Suppliers, Product Categories, Bale Management, Product List
  const [activeTab, setActiveTab] = useState<'suppliers' | 'categories' | 'bales' | 'products'>('suppliers');
  const [editTabToFocus, setEditTabToFocus] = useState<
    'suppliers' | 'categories' | 'bales' | 'products' | null
  >(null);
  const supplierFormRef = React.useRef<HTMLDivElement>(null);
  const categoryFormRef = React.useRef<HTMLDivElement>(null);
  const baleFormRef = React.useRef<HTMLDivElement>(null);
  const productFormRef = React.useRef<HTMLDivElement>(null);
  const [supplierSearch, setSupplierSearch] = useState('');
  const [categorySearch, setCategorySearch] = useState('');
  const [supplierPage, setSupplierPage] = useState(1);
  const [categoryPage, setCategoryPage] = useState(1);
  const [balePage, setBalePage] = useState(1);
  const [baleSearch, setBaleSearch] = useState('');
  const [productPage, setProductPage] = useState(1);
  const [isBaleFormOpen, setIsBaleFormOpen] = useState(false);
  const [isCategoryFormOpen, setIsCategoryFormOpen] = useState(false);
  const [isProductFormOpen, setIsProductFormOpen] = useState(false);
  const [isSupplierFormOpen, setIsSupplierFormOpen] = useState(false);

  // ===================== 1. BALE MANAGEMENT STATE =====================
  const generateBaleCode = () => `BALE-${Math.floor(1000 + Math.random() * 9000)}`;
  const [baleCode, setBaleCode] = useState(generateBaleCode());
  const [baleName, setBaleName] = useState('');
  const [baleCategory, setBaleCategory] = useState('');
  const [baleSupplierId, setBaleSupplierId] = useState('');
  const [balePrice, setBalePrice] = useState<number | ''>('');
  const [baleQuantity, setBaleQuantity] = useState<number | ''>('');
  const [baleDesc, setBaleDesc] = useState('');
  const [editingBaleId, setEditingBaleId] = useState<string | null>(null);

  // Auto-calculated price per piece
  const calculatedPricePerPiece = useMemo(() => {
    if (balePrice && baleQuantity && Number(baleQuantity) > 0) {
      return Number(balePrice) / Number(baleQuantity);
    }
    return 0;
  }, [balePrice, baleQuantity]);

  const handleSaveBale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!baleName.trim()) {
      showFormAlert('Please enter a bale name.');
      return;
    }
    if (!baleCategory.trim()) {
      showFormAlert('Please select a product category.');
      return;
    }
    if (!baleSupplierId) {
      showFormAlert('Please select a supplier.');
      return;
    }
    if (!Number.isFinite(Number(balePrice))) {
      showFormAlert('Please enter a valid bale purchase price.');
      return;
    }
    if (Number(balePrice) <= 0) {
      showFormAlert('The bale purchase price must be greater than zero.');
      return;
    }
    if (!Number.isInteger(Number(baleQuantity))) {
      showFormAlert('Please enter a whole-number bale quantity.');
      return;
    }
    if (Number(baleQuantity) <= 0) {
      showFormAlert('The bale quantity must be greater than zero.');
      return;
    }
    const suppObj = suppliers.find((s) => s.id === baleSupplierId);
    if (!suppObj) {
      showFormAlert('Select a valid supplier before saving this bale.');
      return;
    }
    const supplierName = suppObj.name;
    // If editing, update the existing bale; otherwise, add a new bale
    if (editingBaleId) {
      await updateBale(editingBaleId, {
        baleCode,
        baleName: baleName.trim(),
        category: baleCategory,
        supplierId: baleSupplierId,
        supplierName,
        totalPurchasePrice: Number(balePrice),
        quantityPurchase: Number(baleQuantity),
        pricePerPiece: calculatedPricePerPiece,
        description: baleDesc,
      });
      setEditingBaleId(null);
    } else {
      await addBale({
        baleCode,
        baleName: baleName.trim(),
        category: baleCategory,
        supplierId: baleSupplierId,
        supplierName,
        totalPurchasePrice: Number(balePrice),
        quantityPurchase: Number(baleQuantity),
        pricePerPiece: calculatedPricePerPiece,
        description: baleDesc,
        status: 'sealed',
      });
    }

    // Reset Form
    setBaleCode(generateBaleCode());
    setBaleName('');
    setBaleCategory('');
    setBaleSupplierId('');
    setBalePrice('');
    setBaleQuantity('');
    setBaleDesc('');
    setIsBaleFormOpen(false);
  };

  const startEditBale = (b: Bale) => {
    setIsBaleFormOpen(true);
    setEditingBaleId(b.id);
    setBaleCode(b.baleCode);
    setBaleName(b.baleName);
    setBaleCategory(b.category);
    setBaleSupplierId(b.supplierId);
    setBalePrice(b.totalPurchasePrice);
    setBaleQuantity(b.quantityPurchase);
    setBaleDesc(b.description || '');
    setActiveTab('bales');
    setEditTabToFocus('bales');
  };

  // ===================== 2. CATEGORY MANAGEMENT STATE =====================
  const [categoryName, setCategoryName] = useState('');
  const [categoryDesc, setCategoryDesc] = useState('');
  const [categoryColor, setCategoryColor] = useState('#f97316');
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!categoryName.trim()) {
      showFormAlert('Please enter a category name.');
      return;
    }

    if (editingCategoryId) {
      await updateCategory(editingCategoryId, {
        name: categoryName.trim(),
        description: categoryDesc.trim(),
        color: categoryColor,
      });
      setEditingCategoryId(null);
    } else {
      await addCategory({
        name: categoryName.trim(),
        description: categoryDesc.trim(),
        color: categoryColor,
      });
    }

    setCategoryName('');
    setCategoryDesc('');
    setCategoryColor('#f97316');
    setIsCategoryFormOpen(false);
  };

  const startEditCategory = (c: Category) => {
    setIsCategoryFormOpen(true);
    setEditingCategoryId(c.id);
    setCategoryName(c.name);
    setCategoryDesc(c.description || '');
    setCategoryColor(c.color || '#f97316');
    setActiveTab('categories');
    setEditTabToFocus('categories');
  };

  // ===================== 3. PRODUCT LIST STATE =====================
  const [productName, setProductName] = useState('');
  const [productCategory, setProductCategory] = useState('');
  const [productBaleCode, setProductBaleCode] = useState('');
  const [productQty, setProductQty] = useState<number | ''>('');
  const [productSellingPrice, setProductSellingPrice] = useState<number | ''>('');
  const [productCostPrice, setProductCostPrice] = useState<number | ''>('');
  const [productSize, setProductSize] = useState('M');
  const [productImageUrls, setProductImageUrls] = useState<string[]>([]);
  const [productImageFiles, setProductImageFiles] = useState<File[]>([]);
  const [isProductSaving, setIsProductSaving] = useState(false);
  const [productLink, setProductLink] = useState('');
  const [productDesc, setProductDesc] = useState('');
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [productSearch, setProductSearch] = useState('');
  const productImagePreviews = useMemo(
    () => productImageFiles.map((file) => URL.createObjectURL(file)),
    [productImageFiles],
  );

  useEffect(
    () => () => productImagePreviews.forEach((preview) => URL.revokeObjectURL(preview)),
    [productImagePreviews],
  );

  // Handle Bale selection to automatically fill cost price
  const handleSelectProductBale = (selectedCode: string) => {
    setProductBaleCode(selectedCode);
    const selectedBale = bales.find((bale) => bale.baleCode === selectedCode);
    const productBeingEdited =
      selectedCode === '' && editingProductId
        ? products.find((product) => product.id === editingProductId)
        : undefined;

    setProductCategory(selectedBale?.category || productBeingEdited?.category || '');

    if (selectedBale?.pricePerPiece) {
      setProductCostPrice(Math.round(selectedBale.pricePerPiece));
    }
  };

  const getProductCategory = (baleCode: string, fallbackCategory = '') => {
    const bale = bales.find((item) => item.baleCode === baleCode);
    return bale?.category || fallbackCategory || 'Apparel';
  };

  const handleProductImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.currentTarget.files || []);
    e.currentTarget.value = '';
    if (files.length === 0) return;

    if (productImageUrls.length + productImageFiles.length + files.length > MAX_PRODUCT_IMAGES) {
      showFormAlert(`You can upload up to ${MAX_PRODUCT_IMAGES} photos per product.`, 'error');
      return;
    }

    const invalidType = files.find((file) => !PRODUCT_IMAGE_EXTENSIONS[file.type]);
    if (invalidType) {
      showFormAlert(`${invalidType.name} is not a supported image format. Use JPEG, PNG, WebP, GIF, or AVIF.`, 'error');
      return;
    }

    const oversizedFile = files.find((file) => file.size > MAX_PRODUCT_IMAGE_SIZE);
    if (oversizedFile) {
      showFormAlert(`${oversizedFile.name} exceeds the 5 MB per-photo limit.`, 'error');
      return;
    }

    setProductImageFiles((previous) => [...previous, ...files]);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!productName.trim()) {
      showFormAlert('Please enter a product name.');
      return;
    }
    if (!productBaleCode) {
      showFormAlert('Please select a bale category/code.');
      return;
    }
    const matchedBale = bales.find((b) => b.baleCode === productBaleCode);
    if (!matchedBale) {
      showFormAlert('Please select a valid bale category/code.');
      return;
    }
    if (!Number.isInteger(Number(productQty))) {
      showFormAlert('Please enter a whole-number product quantity.');
      return;
    }
    if (Number(productQty) <= 0) {
      showFormAlert('The product quantity must be greater than zero.');
      return;
    }
    if (!Number.isFinite(Number(productSellingPrice))) {
      showFormAlert('Please enter a valid selling price.');
      return;
    }
    if (Number(productSellingPrice) <= 0) {
      showFormAlert('The selling price must be greater than zero.');
      return;
    }
    if (
      productCostPrice !== '' &&
      (!Number.isFinite(Number(productCostPrice)) || Number(productCostPrice) < 0)
    ) {
      showFormAlert('Please enter a valid non-negative cost price.');
      return;
    }

    const baleName = matchedBale.baleName;
    const categoryForSave = matchedBale.category;
    const productId = editingProductId || `prod_${Date.now()}`;
    const originalProduct = editingProductId
      ? products.find((product) => product.id === editingProductId)
      : undefined;
    const originalImageUrls = originalProduct ? getProductImageUrls(originalProduct) : [];

    setIsProductSaving(true);
    try {
      const uploaded = await uploadProductImageFiles(productId, productImageFiles);
      const imageUrls = [...productImageUrls, ...uploaded.urls];
      const productData = {
        name: productName.trim(),
        category: categoryForSave,
        baleCode: productBaleCode,
        baleName,
        availableQuantity: Number(productQty),
        sellingPrice: Number(productSellingPrice),
        costPrice: Number(productCostPrice) || 0,
        size: productSize || 'Free Size',
        imageUrl: imageUrls[0] || '',
        imageUrls,
        productLink,
        description: productDesc,
      };

      const saved = editingProductId
        ? await updateProduct(editingProductId, productData)
        : await addProduct({ ...productData, barcode: '' }, productId);

      if (!saved) {
        if (uploaded.paths.length > 0) {
          const { error } = await supabase.storage.from(PRODUCT_IMAGE_BUCKET).remove(uploaded.paths);
          if (error) {
            showFormAlert(`The product was not saved, and its uploaded photos could not be removed: ${error.message}`, 'error');
          }
        }
        return;
      }

      if (editingProductId) {
        const removedImagePaths = originalImageUrls
          .filter((imageUrl) => !imageUrls.includes(imageUrl))
          .map(getProductImageStoragePath)
          .filter((path): path is string => path !== null);
        if (removedImagePaths.length > 0) {
          const { error } = await supabase.storage.from(PRODUCT_IMAGE_BUCKET).remove(removedImagePaths);
          if (error) {
            showFormAlert(`Product saved, but removed photos could not be deleted from storage: ${error.message}`, 'error');
          }
        }
      }

      setProductName('');
      setProductCategory('');
      setProductBaleCode('');
      setProductQty('');
      setProductSellingPrice('');
      setProductCostPrice('');
      setProductSize('M');
      setProductImageUrls([]);
      setProductImageFiles([]);
      setProductLink('');
      setProductDesc('');
      setEditingProductId(null);
      setIsProductFormOpen(false);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      showFormAlert(`Could not save product photos. ${message}`, 'error');
    } finally {
      setIsProductSaving(false);
    }
  };

  const startEditProduct = (p: Product) => {
    setIsProductFormOpen(true);
    setEditingProductId(p.id);
    setProductName(p.name);
    setProductCategory(getProductCategory(p.baleCode || '', p.category));
    setProductBaleCode(p.baleCode || '');
    setProductQty(p.availableQuantity);
    setProductSellingPrice(p.sellingPrice);
    setProductCostPrice(p.costPrice || 0);
    setProductSize(p.size || 'M');
    setProductImageUrls(getProductImageUrls(p));
    setProductImageFiles([]);
    setProductLink(p.productLink || '');
    setProductDesc(p.description || '');
    setActiveTab('products');
    setEditTabToFocus('products');
  };

  const getProductMissingDays = (productId: string) => {
    const activeLostLogs = itemStatusLogs.filter(
      (log) =>
        log.productId === productId &&
        log.type === 'lost' &&
        log.status !== 'found' &&
        log.quantity > 0
    );

    if (activeLostLogs.length === 0) return 0;

    const latestLostLog = activeLostLogs.reduce((latest, current) => {
      const latestTime = new Date(latest.date).getTime();
      const currentTime = new Date(current.date).getTime();
      return currentTime > latestTime ? current : latest;
    });

    const daysSinceMissing = Math.max(
      0,
      Math.floor((Date.now() - new Date(latestLostLog.date).getTime()) / (1000 * 60 * 60 * 24))
    );

    return daysSinceMissing;
  };

  const remainingProducts = useMemo(
    () =>
      products.filter((product) => {
        const quantity = Number(product.availableQuantity);
        return Number.isFinite(quantity) && quantity > 0;
      }),
    [products],
  );
  const filteredProductsList = useMemo(() => {
    return remainingProducts
      .filter((p) => {
        const q = productSearch.toLowerCase();
        return (
          p.name.toLowerCase().includes(q) ||
          getProductCategory(p.baleCode || '', p.category).toLowerCase().includes(q) ||
          (p.baleCode && p.baleCode.toLowerCase().includes(q)) ||
          p.barcode.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [remainingProducts, productSearch, bales]);
  const filteredSuppliers = useMemo(() => {
    const query = supplierSearch.trim().toLocaleLowerCase();
    if (!query) return suppliers;

    return suppliers.filter((supplier) =>
      [
        supplier.name,
        supplier.contactPerson,
        supplier.email,
        supplier.phone,
        supplier.address,
        supplier.description,
        supplier.totalBalesSourced,
      ].some((value) => String(value ?? '').toLocaleLowerCase().includes(query)),
    );
  }, [suppliers, supplierSearch]);
  const filteredCategories = useMemo(() => {
    const query = categorySearch.trim().toLocaleLowerCase();
    if (!query) return categories;

    return categories.filter((category) =>
      [category.name, category.description, category.totalInStock].some((value) =>
        String(value ?? '').toLocaleLowerCase().includes(query),
      ),
    );
  }, [categories, categorySearch]);
  const visibleSuppliers = filteredSuppliers.slice(
    (supplierPage - 1) * PAGE_SIZE,
    supplierPage * PAGE_SIZE,
  );
  const visibleCategories = filteredCategories.slice(
    (categoryPage - 1) * PAGE_SIZE,
    categoryPage * PAGE_SIZE,
  );
  const soldQuantityByBaleCode = useMemo(() => {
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
  }, [orders, products]);
  const filteredBales = useMemo(
    () => {
      const query = baleSearch.toLocaleLowerCase();

      return bales
        .filter((bale) => {
          if (!query) return true;

          const totalCost = bale.totalPurchasePrice || 1;
          const sales = bale.totalSalesMade || 0;
          const difference = Math.abs(sales - totalCost);
          const breakEvenStatus =
            sales > totalCost
              ? `${difference.toLocaleString()} profit`
              : sales === totalCost
                ? 'breakeven break-even'
                : `need ${difference.toLocaleString()} break-even`;
          const searchableValues = [
            bale.baleCode,
            bale.baleName,
            bale.category,
            bale.supplierName,
            bale.quantityPurchase,
            `${bale.quantityPurchase} pcs`,
            bale.totalPurchasePrice,
            bale.totalPurchasePrice.toLocaleString(),
            `₱${bale.totalPurchasePrice.toLocaleString()}`,
            bale.pricePerPiece,
            bale.pricePerPiece.toFixed(2),
            `₱${bale.pricePerPiece.toFixed(2)}`,
            sales,
            sales.toLocaleString(),
            `₱${sales.toLocaleString()}`,
            breakEvenStatus,
            bale.status,
          ];

          return searchableValues.some((value) =>
            String(value).toLocaleLowerCase().includes(query),
          );
        })
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    },
    [bales, baleSearch],
  );
  const visibleBales = filteredBales.slice((balePage - 1) * PAGE_SIZE, balePage * PAGE_SIZE);
  const visibleProducts = filteredProductsList.slice(
    (productPage - 1) * PAGE_SIZE,
    productPage * PAGE_SIZE,
  );

  useEffect(() => {
    setProductPage(1);
  }, [productSearch]);
  useEffect(() => {
    setSupplierPage(1);
  }, [supplierSearch]);
  useEffect(() => {
    setCategoryPage(1);
  }, [categorySearch]);
  useEffect(() => {
    setBalePage(1);
  }, [baleSearch]);
  useEffect(() => {
    if (!editTabToFocus || editTabToFocus !== activeTab) return;

    const formRefs = {
      suppliers: supplierFormRef,
      categories: categoryFormRef,
      bales: baleFormRef,
      products: productFormRef,
    };
    formRefs[editTabToFocus].current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setEditTabToFocus(null);
  }, [activeTab, editTabToFocus]);

  // ===================== 4. BALE SUPPLIERS STATE =====================
  const [supplierCompanyName, setSupplierCompanyName] = useState('');
  const [supplierContactPerson, setSupplierContactPerson] = useState('');
  const [supplierEmail, setSupplierEmail] = useState('');
  const [supplierPhone, setSupplierPhone] = useState('');
  const [supplierAddress, setSupplierAddress] = useState('');
  const [supplierDescription, setSupplierDescription] = useState('');
  const [editingSupplierId, setEditingSupplierId] = useState<string | null>(null);

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supplierCompanyName.trim()) {
      showFormAlert('Please enter a supplier or company name.');
      return;
    }
    if (!supplierContactPerson.trim()) {
      showFormAlert('Please enter the supplier contact person.');
      return;
    }
    if (supplierEmail.trim() && !isValidEmail(supplierEmail)) {
      showFormAlert('Please enter a valid supplier email address.');
      return;
    }
    if (supplierPhone.trim() && !isValidContactNumber(supplierPhone)) {
      showFormAlert('Enter the supplier contact number in 0000-000-0000 format.');
      return;
    }

    if (editingSupplierId) {
      await updateSupplier(editingSupplierId, {
        name: supplierCompanyName.trim(),
        contactPerson: supplierContactPerson.trim(),
        email: supplierEmail.trim(),
        phone: supplierPhone.trim(),
        address: supplierAddress.trim(),
        description: supplierDescription.trim(),
      });
      setEditingSupplierId(null);
    } else {
      await addSupplier({
        name: supplierCompanyName.trim(),
        contactPerson: supplierContactPerson.trim(),
        email: supplierEmail.trim(),
        phone: supplierPhone.trim(),
        address: supplierAddress.trim(),
        description: supplierDescription.trim(),
      });
    }

    setSupplierCompanyName('');
    setSupplierContactPerson('');
    setSupplierEmail('');
    setSupplierPhone('');
    setSupplierAddress('');
    setSupplierDescription('');
    setIsSupplierFormOpen(false);
  };

  const startEditSupplier = (s: Supplier) => {
    setIsSupplierFormOpen(true);
    setEditingSupplierId(s.id);
    setSupplierCompanyName(s.name);
    setSupplierContactPerson(s.contactPerson || '');
    setSupplierEmail(s.email || '');
    setSupplierPhone(formatContactNumber(s.phone || ''));
    setSupplierAddress(s.address || '');
    setSupplierDescription(s.description || '');
    setActiveTab('suppliers');
    setEditTabToFocus('suppliers');
  };

  // ===================== NAV BAR =====================
  return (
    <div className="space-y-6 animate-fade-in pb-16">
      <div className="sticky top-16 sm:top-20 z-30 p-2 sm:p-2.5 rounded-2xl glass-panel grid grid-cols-2 lg:flex lg:flex-wrap items-center gap-2">
        {/* Button 1: Bale Suppliers */}
        <button
          onClick={() => setActiveTab('suppliers')}
          className={`py-2.5 sm:py-3 px-2.5 sm:px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 sm:gap-2 transition cursor-pointer lg:flex-1 ${
            activeTab === 'suppliers'
              ? 'bg-gradient-to-r from-orange-600 to-amber-700 text-white shadow-md'
              : 'text-stone-300 hover:bg-stone-800'
          }`}
        >
          <Truck className="w-4 h-4 text-orange-400 shrink-0" />
          <span className="truncate">Bale Suppliers</span>
          <span className="inventory-count-badge px-1.5 py-0.5 rounded-full bg-stone-950/60 text-[10px] font-mono shrink-0">
            {suppliers.length}
          </span>
        </button>

        {/* Button 2: Product Categories */}
        <button
          onClick={() => setActiveTab('categories')}
          className={`py-2.5 sm:py-3 px-2.5 sm:px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 sm:gap-2 transition cursor-pointer lg:flex-1 ${
            activeTab === 'categories'
              ? 'bg-gradient-to-r from-orange-600 to-amber-700 text-white shadow-md'
              : 'text-stone-300 hover:bg-stone-800'
          }`}
        >
          <Layers className="w-4 h-4 text-orange-400 shrink-0" />
          <span className="truncate">Product Categories</span>
          <span className="inventory-count-badge px-1.5 py-0.5 rounded-full bg-stone-950/60 text-[10px] font-mono shrink-0">
            {categories.length}
          </span>
        </button>

        {/* Button 3: Bale Management (Position Swapped as Requested) */}
        <button
          onClick={() => setActiveTab('bales')}
          className={`py-2.5 sm:py-3 px-2.5 sm:px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 sm:gap-2 transition cursor-pointer lg:flex-1 ${
            activeTab === 'bales'
              ? 'bg-gradient-to-r from-orange-600 to-amber-700 text-white shadow-md'
              : 'text-stone-300 hover:bg-stone-800'
          }`}
        >
          <Boxes className="w-4 h-4 text-orange-400 shrink-0" />
          <span className="truncate">Bale Management</span>
          <span className="inventory-count-badge px-1.5 py-0.5 rounded-full bg-stone-950/60 text-[10px] font-mono shrink-0">
            {bales.length}
          </span>
        </button>

        {/* Button 4: Product List (Position Swapped as Requested) */}
        <button
          onClick={() => setActiveTab('products')}
          className={`py-2.5 sm:py-3 px-2.5 sm:px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 sm:gap-2 transition cursor-pointer lg:flex-1 ${
            activeTab === 'products'
              ? 'bg-gradient-to-r from-orange-600 to-amber-700 text-white shadow-md'
              : 'text-stone-300 hover:bg-stone-800'
          }`}
        >
          <ShoppingBag className="w-4 h-4 text-orange-400 shrink-0" />
          <span className="truncate">Product List</span>
          <span className="inventory-count-badge px-1.5 py-0.5 rounded-full bg-stone-950/60 text-[10px] font-mono shrink-0">
            {remainingProducts.length}
          </span>
        </button>
      </div>

      {/* ===================== TAB 1: BALE SUPPLIERS ===================== */}
      {activeTab === 'suppliers' && (
        <div className="space-y-6">
          {/* Supplier Registration Form */}
          {isSupplierFormOpen ? (
          <div ref={supplierFormRef} className="p-4 sm:p-6 rounded-3xl glass-panel space-y-4 scroll-mt-24">
            <div className="flex items-center justify-between pb-3 border-b border-orange-500/20">
              <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                <Truck className="w-5 h-5 text-orange-400" />
                <span>{editingSupplierId ? 'Edit Supplier Details' : 'Register Bale Supplier'}</span>
              </h2>
              {(
                <button
                  type="button"
                  onClick={() => {
                    setEditingSupplierId(null);
                    setIsSupplierFormOpen(false);
                  }}
                  className="text-xs text-stone-400 hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>
            
            {/* Input Fields */}
            <form onSubmit={handleSaveSupplier} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
                {/* Company Name */}
                <div>
                  <label className="block font-medium text-stone-300 mb-1">Company Name*</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Apex Global Bales Trading"
                    value={supplierCompanyName}
                    onChange={(e) => setSupplierCompanyName(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-stone-950/80 border border-orange-500/25 text-stone-100 text-sm sm:text-xs focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 focus:outline-none transition-all duration-200"
                  />
                </div>

                {/* Contact Person */}
                <div>
                  <label className="block font-medium text-stone-300 mb-1">Contact Person*</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Mr. Robert Tan"
                    value={supplierContactPerson}
                    onChange={(e) => setSupplierContactPerson(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-stone-950/80 border border-orange-500/25 text-stone-100 text-sm sm:text-xs focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 focus:outline-none transition-all duration-200"
                  />
                </div>

                {/* Email Address */}
                <div>
                  <label className="block font-medium text-stone-300 mb-1">Email Address</label>
                  <input
                    type="email"
                    placeholder="supplier@apexbales.com"
                    value={supplierEmail}
                    onChange={(e) => setSupplierEmail(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-stone-950/80 border border-orange-500/25 text-stone-100 text-sm sm:text-xs focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 focus:outline-none transition-all duration-200"
                  />
                </div>

                {/* Contact Number */}
                <div>
                  <label className="block font-medium text-stone-300 mb-1">Contact Number</label>
                  <input
                    type="tel"
                    placeholder="0000-000-0000"
                    maxLength={13}
                    inputMode="numeric"
                    title="Enter exactly 11 digits in 0000-000-0000 format."
                    value={supplierPhone}
                    onChange={(e) => setSupplierPhone(formatContactNumber(e.target.value))}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-stone-950/80 border border-orange-500/25 text-stone-100 text-sm sm:text-xs focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 focus:outline-none transition-all duration-200"
                  />
                </div>

                {/* Supplier Address */}
                <div className="sm:col-span-2">
                  <label className="block font-medium text-stone-300 mb-1">Supplier Address</label>
                  <input
                    type="text"
                    placeholder="Warehouse 4B, Valenzuela City, Metro Manila"
                    value={supplierAddress}
                    onChange={(e) => setSupplierAddress(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-stone-950/80 border border-orange-500/25 text-stone-100 text-sm sm:text-xs focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 focus:outline-none transition-all duration-200"
                  />
                </div>
              </div>

              {/* Description */}
              <div className="text-xs">
                <label className="block font-medium text-stone-300 mb-1">Supplier Description</label>
                <textarea
                  rows={2}
                  placeholder="Notes on supplier payment terms, reliability, delivery speed..."
                  value={supplierDescription}
                  onChange={(e) => setSupplierDescription(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-stone-950/80 border border-orange-500/25 text-stone-100 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 focus:outline-none text-sm sm:text-xs transition-all duration-200"
                />
              </div>

              {/* Submit Button */}
              <button
                type="submit"
                className="w-full sm:w-auto py-3 px-6 rounded-xl bg-gradient-to-r from-orange-600 to-amber-700 hover:from-orange-500 hover:to-amber-600 text-white font-bold text-xs shadow-md shadow-orange-600/30 transition cursor-pointer"
              >
                {editingSupplierId ? 'Update Supplier' : 'Register Supplier'}
              </button>
            </form> 
          </div>
          ) : (
            <button
           type="button"
              onClick={() => {
                setEditingSupplierId(null);
                setSupplierCompanyName('');
                setSupplierContactPerson('');
                setSupplierEmail('');
                setSupplierPhone('');
                setSupplierAddress('');
                setSupplierDescription('');
                setIsSupplierFormOpen(true);
              }}
              className="w-full p-4 rounded-2xl glass-panel border border-orange-500/25 text-orange-300 hover:bg-stone-800/60 font-bold text-sm transition cursor-pointer"
            >
              + Register Bale Supplier
            </button>
          )}

          {/* Card Display */}
          <div className="space-y-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h3 className="text-base font-bold text-white">Registered Bale Suppliers</h3>
              <div className="relative w-full sm:max-w-sm">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-stone-400" />
                <input
                  type="search"
                  value={supplierSearch}
                  onChange={(event) => setSupplierSearch(event.target.value)}
                  placeholder="Search supplier name, contact, phone..."
                  aria-label="Search registered suppliers"
                  className="w-full pl-9 pr-4 py-2.5 rounded-xl bg-stone-950/80 border border-orange-500/25 text-sm sm:text-xs text-stone-100 focus:outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 transition-all duration-200"
                />
              </div>
            </div>
            {filteredSuppliers.length === 0 ? (
              <div className="p-8 text-center rounded-3xl glass-panel text-xs text-stone-400">
                {suppliers.length === 0
                  ? 'No bale suppliers registered yet. Register your suppliers above to track sourcing volumes!'
                  : `No suppliers found matching "${supplierSearch.trim()}".`}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
                {visibleSuppliers.map((s) => (
                  <div
                    key={s.id}
                    className="p-5 rounded-2xl glass-panel glass-panel-hover flex flex-col justify-between border border-orange-500/20 space-y-4 group"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h4 className="text-base font-bold text-white group-hover:text-orange-300 transition">
                            {s.name}
                          </h4>
                          <p className="text-xs text-orange-400 font-medium">{s.contactPerson || 'No contact person'}</p>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            onClick={() => startEditSupplier(s)}
                            className="record-edit-action p-1.5 rounded-lg text-stone-400 hover:text-white hover:bg-stone-800 transition cursor-pointer"
                            title="Edit Supplier"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteTarget({
                                type: 'supplier',
                                id: s.id,
                                title: 'Delete Supplier?',
                                message: 'Are you sure you want to delete this supplier? If you clicked this by accident, click Cancel to keep it.',
                                itemName: s.name,
                                details: [
                                  { label: 'Contact Person', value: s.contactPerson || 'None' },
                                  { label: 'Contact', value: s.phone || s.email || 'N/A' },
                                  { label: 'Address', value: s.address || 'N/A' },
                                ],
                              });
                            }}
                            className="record-delete-action p-1.5 rounded-lg text-stone-400 hover:text-red-400 hover:bg-red-500/10 transition cursor-pointer"
                            title="Delete Supplier"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1 text-xs text-stone-400">
                        {s.email && <p>Email: {s.email}</p>}
                        {s.phone && <p>Phone: {s.phone}</p>}
                        {s.address && <p>Address: {s.address}</p>}
                        {s.description && (
                          <p className="text-[11px] text-stone-500 italic mt-1">{s.description}</p>
                        )}
                      </div>
                    </div>

                    {/* KPI badge: Total Bales Sourced */}
                    <div className="p-3 rounded-xl bg-stone-950/70 border border-orange-500/30 flex items-center justify-between text-xs">
                      <span className="text-stone-300 font-medium">Total Bales Sourced:</span>
                      <span className="font-bold text-orange-400 font-mono text-sm">
                        {s.totalBalesSourced || 0} bales
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Pagination */}
            <Pagination
              totalItems={filteredSuppliers.length}
              currentPage={supplierPage}
              onPageChange={setSupplierPage}
            />
          </div>
        </div>
      )}

      {/* ===================== TAB 2: PRODUCT CATEGORIES ===================== */}
      {activeTab === 'categories' && (
        <div className="space-y-6">
          {/* Category Form */}
          {isCategoryFormOpen ? (
          <div ref={categoryFormRef} className="p-4 sm:p-6 rounded-3xl glass-panel space-y-4 scroll-mt-24">
            <div className="flex items-center justify-between pb-3 border-b border-orange-500/20">
              <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                <Layers className="w-5 h-5 text-orange-400" />
                <span>{editingCategoryId ? 'Edit Category' : 'Add Product Category'}</span>
              </h2>
              {(
                <button
                  type="button"
                  onClick={() => {
                    setEditingCategoryId(null);
                    setIsCategoryFormOpen(false);
                  }}
                  className="text-xs text-stone-400 hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>
            
            {/* Input Fields */}
            <form onSubmit={handleSaveCategory} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                {/* Category Name */}
                <div>
                  <label className="block font-medium text-stone-300 mb-1">Category Name *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Vintage Leather Jackets, Shoes, Caps"
                    value={categoryName}
                    onChange={(e) => setCategoryName(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-stone-950/80 border border-orange-500/25 text-stone-100 text-sm sm:text-xs focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 focus:outline-none transition-all duration-200"
                  />
                </div>

                {/* Category Accent Color */}
                <div>
                  <label className="block font-medium text-stone-300 mb-1">Category Color</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={categoryColor}
                      onChange={(e) => setCategoryColor(e.target.value)}
                      className="w-10 h-10 rounded-xl cursor-pointer bg-transparent border-0"
                    />
                    <input
                      type="text"
                      value={categoryColor}
                      onChange={(e) => setCategoryColor(e.target.value)}
                      aria-label="Category color hex value"
                      className="flex-1 px-3 py-2 rounded-xl bg-stone-950 border border-orange-500/20 text-stone-100 font-mono text-xs focus:outline-none"
                    />
                  </div>
                </div>
                {/* Description */}
                <div>
                  <label className="block font-medium text-stone-300 mb-1">Product Category Description</label>
                  <textarea
                    rows={1}
                    placeholder="e.g. Heavyweight genuine leather, winter jackets"
                    value={categoryDesc}
                    onChange={(e) => setCategoryDesc(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl bg-stone-950/80 border border-orange-500/25 text-stone-100 text-sm sm:text-xs focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 focus:outline-none transition-all duration-200"
                  />
                </div>
              </div>
              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="submit"
                  className="w-full sm:w-auto py-3 px-6 rounded-xl bg-gradient-to-r from-orange-600 to-amber-700 hover:from-orange-500 hover:to-amber-600 text-white font-bold text-xs shadow-md shadow-orange-600/30 transition cursor-pointer"
                >
                  {editingCategoryId ? 'Update Category' : 'Add Category'}
                </button>
              </div>
            </form>
          </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setEditingCategoryId(null);
                setCategoryName('');
                setCategoryDesc('');
                setCategoryColor('#f97316');
                setIsCategoryFormOpen(true);
              }}
              className="w-full p-4 rounded-2xl glass-panel border border-orange-500/25 text-orange-300 hover:bg-stone-800/60 font-bold text-sm transition cursor-pointer"
            >
              + Add Product Category
            </button>
          )}

          {/* Card Display */}
          <div className="space-y-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h3 className="text-base font-bold text-white">Registered Categories</h3>
              <div className="relative w-full sm:max-w-sm">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-stone-400" />
                <input
                  type="search"
                  value={categorySearch}
                  onChange={(event) => setCategorySearch(event.target.value)}
                  placeholder="Search category name or description..."
                  aria-label="Search registered product categories"
                  className="w-full pl-9 pr-4 py-2.5 rounded-xl bg-stone-950/80 border border-orange-500/25 text-sm sm:text-xs text-stone-100 focus:outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 transition-all duration-200"
                />
              </div>
            </div>

            {filteredCategories.length === 0 ? (
              <div className="p-8 text-center rounded-3xl glass-panel text-xs text-stone-400">
                {categories.length === 0
                  ? 'No product categories registered yet.'
                  : `No categories found matching "${categorySearch.trim()}".`}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
                {visibleCategories.map((cat) => (
                  <div
                    key={cat.id}
                    className="p-5 rounded-2xl glass-panel glass-panel-hover flex flex-col justify-between border border-orange-500/20 space-y-4 group"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3">
                          {/* Category Color */}
                          <span
                            className="w-7 h-7 rounded-full shadow-md shrink-0 border border-white/20 flex items-center justify-center text-white text-[10px] font-bold"
                            style={{ backgroundColor: cat.color || '#ea580c' }}
                          >
                          </span>
                          <div>
                            {/* Category Name */}
                            <h4 className="text-base font-bold text-white group-hover:text-orange-300 transition">
                              {cat.name}
                            </h4>
                            {/* Category Description */}
                            <p className="text-xs text-stone-400 line-clamp-2">
                              {cat.description || 'Thrift category'}
                            </p>
                          </div>
                        </div>

                        {/* Action Buttons */}
                        <div className="flex items-center gap-1 shrink-0">
                          {/* Edit Button */}
                          <button
                            onClick={() => startEditCategory(cat)}
                            className="record-edit-action p-1.5 rounded-lg text-stone-400 hover:text-white hover:bg-stone-800 transition cursor-pointer"
                            title="Edit Category"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          {/* Delete Button */}
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteTarget({
                                type: 'category',
                                id: cat.id,
                                title: 'Delete Product Category?',
                                message: 'Are you sure you want to delete this category? If you clicked this by accident, click Cancel to keep it.',
                                itemName: cat.name,
                                details: [
                                  { label: 'Current In-Stock Items', value: `${cat.totalInStock || 0} items` },
                                  { label: 'Description', value: cat.description || 'N/A' },
                                ],
                              });
                            }}
                            className="record-delete-action p-1.5 rounded-lg text-stone-400 hover:text-red-400 hover:bg-red-500/10 transition cursor-pointer"
                            title="Delete Category"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Total In Stock */}
                    <div className="p-3 rounded-xl bg-stone-950/70 border border-orange-500/30 flex items-center justify-between text-xs">
                      <span className="text-stone-400">Total In Stock:</span>
                      <span className="font-bold text-emerald-400 font-mono">
                        {cat.totalInStock || 0} items
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Pagination */}
            <Pagination
              totalItems={filteredCategories.length}
              currentPage={categoryPage}
              onPageChange={setCategoryPage}
            />
          </div>
        </div>
      )}

      {/* ===================== TAB 3: BALE MANAGEMENT (Swapped to position 3) ===================== */}
      {activeTab === 'bales' && (
        <div className="space-y-6">
          {isBaleFormOpen ? (
          <div ref={baleFormRef} className="p-4 sm:p-6 rounded-3xl glass-panel space-y-4 scroll-mt-24">
            <div className="flex items-center justify-between pb-3 border-b border-orange-500/20">
              <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                <Boxes className="w-5 h-5 text-orange-400" />
                <span>{editingBaleId ? 'Edit Bale Record' : 'Enter New Bale Record'}</span>
              </h2>
              {(
                <button
                  type="button"
                  onClick={() => {
                    setEditingBaleId(null);
                    setIsBaleFormOpen(false);
                  }}
                  className="text-xs text-stone-400 hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>

            {/* Input Fields */}
            <form onSubmit={handleSaveBale} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
                {/* Bale Name */}
                <div>
                  <label className="block font-medium text-stone-300 mb-1">Bale Name*</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Vintage Leather Jackets Grade A"
                    value={baleName}
                    onChange={(e) => setBaleName(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-stone-950/80 border border-orange-500/25 text-stone-100 text-sm sm:text-xs focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 focus:outline-none transition-all duration-200"
                  />
                </div>

                {/* Bale Code (Auto-generated) */}
                <div>
                  <label className="block font-medium text-stone-300 mb-1">
                    Bale Code (Auto-Generated)
                  </label>
                  <input
                    type="text"
                    readOnly
                    value={baleCode}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-stone-950/60 border border-orange-500/30 text-orange-400 font-mono font-bold text-sm sm:text-xs"
                  />
                </div>

                {/* Product Category - Direct Selection from Product Categories */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-medium text-stone-300">Select Product Category *</label>
                    <button
                      type="button"
                      onClick={() => setActiveTab('categories')}
                      className="text-[10px] text-orange-400 hover:text-orange-300 underline cursor-pointer"
                    >
                      Categories ({categories.length})
                    </button>
                  </div>

                  <select
                    value={baleCategory}
                    onChange={(e) => setBaleCategory(e.target.value)}
                    required
                    className="w-full px-3.5 py-2.5 rounded-xl bg-stone-950/80 border border-orange-500/25 text-stone-100 text-sm sm:text-xs focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 focus:outline-none transition-all duration-200 cursor-pointer hover:border-orange-500/50"
                  >
                    <option value="">-- Select Product Category ({categories.length} available) --</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Select Supplier */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-medium text-stone-300">Select Supplier *</label>
                    <button
                      type="button"
                      onClick={() => setActiveTab('suppliers')}
                      className="text-[10px] text-orange-400 hover:text-orange-300 underline cursor-pointer"
                    >
                      Suppliers ({suppliers.length})
                    </button>
                  </div>
                  <select
                    value={baleSupplierId}
                    onChange={(e) => setBaleSupplierId(e.target.value)}
                    required
                    className="w-full px-3.5 py-2.5 rounded-xl bg-stone-950/80 border border-orange-500/25 text-stone-100 text-sm sm:text-xs focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 focus:outline-none transition-all duration-200 cursor-pointer hover:border-orange-500/50"
                  >
                    <option value="">-- Select Supplier ({suppliers.length} available) --</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.contactPerson || 'Supplier'})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Total Bale Purchase Price */}
                <div>
                  <label className="block font-medium text-stone-300 mb-1">Total Bale Purchase Price (₱) *</label>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    placeholder="12000"
                    value={balePrice}
                    onChange={(e) =>
                      setBalePrice(e.target.value === '' ? '' : Number(e.target.value))
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl bg-stone-950/80 border border-orange-500/25 text-stone-100 text-sm sm:text-xs font-mono focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 focus:outline-none transition-all duration-200"
                  />
                </div>

                {/* Quantity Purchase */}
                <div>
                  <label className="block font-medium text-stone-300 mb-1">Quantity Purchase (pcs) *</label>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    required
                    placeholder="100"
                    value={baleQuantity}
                    onChange={(e) =>
                      setBaleQuantity(e.target.value === '' ? '' : Number(e.target.value))
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl bg-stone-950/80 border border-orange-500/25 text-stone-100 text-sm sm:text-xs font-mono focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 focus:outline-none transition-all duration-200"
                  />
                </div>

                {/* Calculated Price per Piece */}
                <div>
                  <label className="block font-medium text-stone-300 mb-1">
                    Price per Piece (₱) - Auto-Calculated
                  </label>
                  <div className="w-full px-3.5 py-2.5 rounded-xl bg-stone-950/80 border border-orange-500/30 text-amber-400 font-mono font-bold text-sm sm:text-xs flex items-center justify-between">
                    <span>₱{calculatedPricePerPiece.toFixed(2)}</span>
                    <span className="text-[10px] text-stone-400 font-sans font-normal">/ piece</span>
                  </div>
                </div>

                {/* Description */}
                <div className="sm:col-span-2">
                  <label className="block font-medium text-stone-300 mb-1">Bale Description</label>
                  <input
                    type="text"
                    placeholder="Grade quality, tags, bundle details, batch origin..."
                    value={baleDesc}
                    onChange={(e) => setBaleDesc(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-stone-950/80 border border-orange-500/25 text-stone-100 text-sm sm:text-xs focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 focus:outline-none transition-all duration-200"
                  />
                </div>
              </div>

              <button
                type="submit"
                className="w-full sm:w-auto py-3 px-6 rounded-xl bg-gradient-to-r from-orange-600 to-amber-700 hover:from-orange-500 hover:to-amber-600 text-white font-bold text-xs shadow-md shadow-orange-600/30 transition cursor-pointer"
              >
                {editingBaleId ? 'Update Bale Record' : 'Save Bale Record'}
              </button>
            </form>
          </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setEditingBaleId(null);
                setBaleCode(generateBaleCode());
                setBaleName('');
                setBaleCategory('');
                setBaleSupplierId('');
                setBalePrice('');
                setBaleQuantity('');
                setBaleDesc('');
                setIsBaleFormOpen(true);
              }}
              className="w-full p-4 rounded-2xl glass-panel border border-orange-500/25 text-orange-300 hover:bg-stone-800/60 font-bold text-sm transition cursor-pointer"
            >
              + Add Bale Record
            </button>
          )}

          {/* Database Table Below */}
          <div className="p-4 sm:p-6 rounded-3xl glass-panel space-y-4">
            <div className="flex flex-col gap-3 border-b border-orange-500/20 pb-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="text-base font-bold text-white">Bales Inventory & Break-Even Database</h3>
              </div>
              <div className="relative w-full sm:max-w-sm">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-stone-400" />
                <input
                  type="search"
                  value={baleSearch}
                  onChange={(event) => setBaleSearch(event.target.value)}
                  placeholder="Search bale code, name, category, supplier..."
                  aria-label="Search bales by code, name, category, supplier, prices, sales, break-even, or status"
                  className="w-full pl-9 pr-4 py-2.5 rounded-xl bg-stone-950/80 border border-orange-500/25 text-sm sm:text-xs text-stone-100 focus:outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 transition-all duration-200"
                />
              </div>
            </div>

            {filteredBales.length === 0 ? (
              <p className="text-center py-8 text-xs text-stone-400">
                {bales.length === 0
                  ? 'No bales entered yet. Use the form above to add your first bale.'
                  : `No bales found matching "${baleSearch}".`}
              </p>
            ) : (
              <div>
                {/* Mobile Cards for Bales (Visible on phones & small screens) */}
                <div className="block md:hidden space-y-3">
                  {visibleBales.map((b) => {
                    const totalCost = b.totalPurchasePrice || 1;
                    const sales = b.totalSalesMade || 0;
                    const progressPct = Math.min(100, Math.round((sales / totalCost) * 100));
                    const isBreakEven = sales >= totalCost;
                    const diff = Math.abs(sales - totalCost);

                    return (
                      <div
                        key={b.id}
                        className="p-4 rounded-2xl bg-stone-950/70 border border-orange-500/20 space-y-3"
                      >
                        {/* Bale Information */}
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <span className="font-bold text-orange-400 font-mono text-sm block">
                              {b.baleCode}
                            </span>
                            <h4 className="font-bold text-white text-sm">{b.baleName}</h4>
                            <p className="text-[11px] text-stone-400">
                              {b.category} • <span className="text-orange-400">{b.supplierName}</span>
                            </p>
                          </div>

                          <select
                            value={b.status}
                            onChange={(e) => updateBale(b.id, { status: e.target.value as any })}
                            className={`text-[10px] font-bold px-2 py-1 rounded-lg border uppercase focus:outline-none cursor-pointer shrink-0 ${
                              b.status === 'sealed'
                                ? 'bg-blue-950/80 text-blue-300 border-blue-500/40'
                                : b.status === 'opened'
                                ? 'bg-amber-950/80 text-amber-300 border-amber-500/40'
                                : 'bg-stone-800 text-stone-400 border-stone-700'
                            }`}
                          >
                            <option value="sealed">Sealed</option>
                            <option value="opened">Opened</option>
                            <option value="depleted">Depleted</option>
                          </select>
                        </div>

                        {/* Financial Metrics */}
                        <div className="grid grid-cols-3 gap-2 text-xs py-1 border-t border-stone-800">
                          <div>
                            <span className="text-[10px] text-stone-400 block">Pieces</span>
                            <span className="font-bold text-white font-mono">{b.quantityPurchase} pcs</span>
                          </div>
                          <div>
                            <span className="text-[10px] text-stone-400 block">Total Price</span>
                            <span className="font-bold text-stone-200 font-mono">
                              ₱{b.totalPurchasePrice.toLocaleString()}
                            </span>
                          </div>
                          <div>
                            <span className="text-[10px] text-stone-400 block">Price / Pc</span>
                            <span className="font-bold text-amber-400 font-mono">
                              ₱{b.pricePerPiece.toFixed(2)}
                            </span>
                          </div>
                        </div>

                        {/* Break-Even Progress */}
                        <div className="space-y-1.5 pt-1 border-t border-stone-800">
                          <div className="flex justify-between items-center text-xs">
                            <span className="text-stone-400 text-[11px]">
                              Sales Made: ₱{sales.toLocaleString()} /{' '}
                              {isOrdersLoaded
                                ? `${soldQuantityByBaleCode.get(b.baleCode.trim().toLowerCase()) || 0} pcs`
                                : '...'}
                            </span>
                            {isBreakEven ? (
                              <span className="text-emerald-400 font-bold text-[11px] font-mono">
                                +{diff > 0 ? `₱${diff.toLocaleString()} Profit` : 'Breakeven!'}
                              </span>
                            ) : (
                              <span className="text-amber-400 font-medium text-[11px] font-mono">
                                Need: ₱{diff.toLocaleString()}
                              </span>
                            )}
                          </div>
                          <div className="w-full h-2 rounded-full bg-stone-900 overflow-hidden border border-stone-800">
                            <div
                              className={`h-full transition-all duration-500 rounded-full ${
                                isBreakEven
                                  ? 'bg-gradient-to-r from-emerald-500 to-teal-400'
                                  : 'bg-gradient-to-r from-orange-500 to-amber-400'
                              }`}
                              style={{ width: `${Math.min(100, Math.max(5, progressPct))}%` }}
                            />
                          </div>
                        </div>

                        {/* Actions */}
                        <div className="flex items-center justify-end gap-2 pt-2 border-t border-stone-800">
                          <button
                            onClick={() => startEditBale(b)}
                            className="record-edit-action px-3 py-1.5 rounded-lg bg-stone-800 text-stone-200 text-xs font-semibold flex items-center gap-1 cursor-pointer transition hover:bg-stone-700"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteTarget({
                                type: 'bale',
                                id: b.id,
                                title: 'Delete Bale Record?',
                                message: 'Are you sure you want to delete this bale? If you clicked this by accident, click Cancel to keep it.',
                                itemName: `${b.baleCode} - ${b.baleName}`,
                                details: [
                                  { label: 'Category', value: b.category },
                                  { label: 'Cost Price', value: `₱${b.totalPurchasePrice.toLocaleString()}` },
                                  { label: 'Total Pieces', value: `${b.quantityPurchase} pcs` },
                                  { label: 'Supplier', value: b.supplierName },
                                ],
                              });
                            }}
                            className="record-delete-action px-3 py-1.5 rounded-lg bg-red-950/60 text-red-300 text-xs font-semibold flex items-center gap-1 border border-red-500/30 cursor-pointer transition hover:bg-red-900"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Full Table View (Visible on md and larger) */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-orange-500/20 text-stone-400 uppercase text-[11px]">
                        <th className="py-3 px-3">Bale Code & Name</th>
                        <th className="py-3 px-3">Category & Supplier</th>
                        <th className="py-3 px-3 text-center">Pieces</th>
                        <th className="py-3 px-3 text-right">Total Bale Price</th>
                        <th className="py-3 px-3 text-right">Price / Piece</th>
                        <th className="py-3 px-3 text-right">Sales Made / Qty Sold</th>
                        <th className="py-3 px-4 min-w-[200px]">Break-Even Status</th>
                        <th className="py-3 px-3 text-center">Status</th>
                        <th className="py-3 px-3 text-center">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-800 font-mono">
                      {visibleBales.map((b) => {
                        const totalCost = b.totalPurchasePrice || 1;
                        const sales = b.totalSalesMade || 0;
                        const progressPct = Math.min(100, Math.round((sales / totalCost) * 100));
                        const isBreakEven = sales >= totalCost;
                        const diff = Math.abs(sales - totalCost);

                        return (
                          <tr key={b.id} className="hover:bg-stone-800/40 transition">
                            <td className="py-3.5 px-3">
                              <span className="font-bold text-orange-400 block">{b.baleCode}</span>
                              <span className="font-sans text-stone-200">{b.baleName}</span>
                            </td>
                            <td className="py-3.5 px-3 font-sans">
                              <span className="text-stone-300 block">{b.category}</span>
                              <span className="text-[10px] text-stone-500">{b.supplierName}</span>
                            </td>
                            <td className="py-3.5 px-3 text-center font-bold text-white">
                              {b.quantityPurchase} pcs
                            </td>
                            <td className="py-3.5 px-3 text-right font-medium text-stone-200">
                              ₱{b.totalPurchasePrice.toLocaleString()}
                            </td>
                            <td className="py-3.5 px-3 text-right text-amber-400">
                              ₱{b.pricePerPiece.toFixed(2)}
                            </td>
                            <td className="whitespace-nowrap py-3.5 px-3 text-right font-bold text-emerald-400">
                              ₱{sales.toLocaleString()} /{' '}
                              {isOrdersLoaded
                                ? `${soldQuantityByBaleCode.get(b.baleCode.trim().toLowerCase()) || 0} pcs`
                                : '...'}
                            </td>

                            {/* Break-even status indicator as requested */}
                            <td className="py-3.5 px-4 font-sans">
                              <div className="space-y-1">
                                <div className="flex justify-between text-[11px]">
                                  {isBreakEven ? (
                                    <span className="text-emerald-400 font-bold font-mono">
                                      +{diff > 0 ? `₱${diff.toLocaleString()} Profit` : 'Breakeven!'}
                                    </span>
                                  ) : (
                                    <span className="text-amber-400 font-medium font-mono">
                                      Need: ₱{diff.toLocaleString()}
                                    </span>
                                  )}
                                </div>
                                <div className="w-full h-2 rounded-full bg-stone-900 overflow-hidden border border-stone-800">
                                  <div
                                    className={`h-full transition-all duration-500 rounded-full ${
                                      isBreakEven
                                        ? 'bg-gradient-to-r from-emerald-500 to-teal-400'
                                        : 'bg-gradient-to-r from-orange-500 to-amber-400'
                                    }`}
                                    style={{ width: `${Math.min(100, Math.max(5, progressPct))}%` }}
                                  />
                                </div>
                              </div>
                            </td>

                            {/* Status: sealed / opened / depleted */}
                            <td className="py-3.5 px-3 text-center font-sans">
                              <select
                                value={b.status}
                                onChange={(e) => updateBale(b.id, { status: e.target.value as any })}
                                className={`text-[11px] font-bold px-2 py-1 rounded-lg border uppercase focus:outline-none cursor-pointer ${
                                  b.status === 'sealed'
                                    ? 'bg-blue-950/80 text-blue-300 border-blue-500/40'
                                    : b.status === 'opened'
                                    ? 'bg-amber-950/80 text-amber-300 border-amber-500/40'
                                    : 'bg-stone-800 text-stone-400 border-stone-700'
                                }`}
                              >
                                <option value="sealed">Sealed</option>
                                <option value="opened">Opened</option>
                                <option value="depleted">Depleted</option>
                              </select>
                            </td>

                            {/* Actions: Edit & Delete */}
                            <td className="py-3.5 px-3 text-center">
                              <div className="flex items-center justify-center gap-1.5">
                                <button
                                  onClick={() => startEditBale(b)}
                                  className="record-edit-action p-1.5 rounded-lg bg-stone-800 hover:bg-stone-700 text-stone-300 hover:text-white transition cursor-pointer"
                                  title="Edit Bale"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDeleteTarget({
                                      type: 'bale',
                                      id: b.id,
                                      title: 'Delete Bale Record?',
                                      message: 'Are you sure you want to delete this bale? If you clicked this by accident, click Cancel to keep it.',
                                      itemName: `${b.baleCode} - ${b.baleName}`,
                                      details: [
                                        { label: 'Category', value: b.category },
                                        { label: 'Cost Price', value: `₱${b.totalPurchasePrice.toLocaleString()}` },
                                        { label: 'Total Pieces', value: `${b.quantityPurchase} pcs` },
                                        { label: 'Supplier', value: b.supplierName },
                                      ],
                                    });
                                  }}
                                  className="record-delete-action p-1.5 rounded-lg bg-red-950/60 hover:bg-red-900 text-red-300 hover:text-white border border-red-500/30 transition cursor-pointer"
                                  title="Delete Bale"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <Pagination
                  totalItems={filteredBales.length}
                  currentPage={balePage}
                  onPageChange={setBalePage}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================== TAB 4: PRODUCT LIST (Swapped to position 4) ===================== */}
      {activeTab === 'products' && (
        <div className="space-y-6">
          {/* Form */}
          {isProductFormOpen ? (
          <div ref={productFormRef} className="p-4 sm:p-6 rounded-3xl glass-panel space-y-4 scroll-mt-24">
            <div className="flex items-center justify-between pb-3 border-b border-orange-500/20">
              <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                <ShoppingBag className="w-5 h-5 text-orange-400" />
                <span>{editingProductId ? 'Edit Product Item' : 'List New Product'}</span>
              </h2>
              {(
                <button
                  type="button"
                  onClick={() => {
                    setEditingProductId(null);
                    setProductImageUrls([]);
                    setProductImageFiles([]);
                    setIsProductFormOpen(false);
                  }}
                  className="text-xs text-stone-400 hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>

            <form onSubmit={handleSaveProduct} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
                {/* Product Name */}
                <div>
                  <label className="block font-medium text-stone-300 mb-1">Product Name *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Nike Dunk Low Retro"
                    value={productName}
                    onChange={(e) => setProductName(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-stone-950/80 border border-orange-500/25 text-stone-100 text-sm sm:text-xs focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 focus:outline-none transition-all duration-200"
                  />
                </div>

                {/* Bale Category / Bale Code Selection */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-medium text-stone-300">Select Bale Category / Code *</label>
                    <button
                      type="button"
                      onClick={() => setActiveTab('bales')}
                      className="text-[10px] text-orange-400 hover:text-orange-300 underline cursor-pointer"
                    >
                      Bales ({bales.length})
                    </button>
                  </div>
                  <select
                    value={productBaleCode}
                    onChange={(e) => handleSelectProductBale(e.target.value)}
                    required
                    className="w-full px-3.5 py-2.5 rounded-xl bg-stone-950/80 border border-orange-500/25 text-stone-100 text-sm sm:text-xs focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 focus:outline-none transition-all duration-200 cursor-pointer hover:border-orange-500/50"
                  >
                    <option value="">-- Select Bale Category / Code --</option>
                    {bales.map((b) => (
                      <option key={b.id} value={b.baleCode}>
                        {b.baleCode} - {b.baleName} (Cost: ₱{b.pricePerPiece ? b.pricePerPiece.toFixed(2) : 0})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Category is inherited from the selected bale. */}
                <div>
                  <label className="block font-medium text-stone-300 mb-1">Product Category (Auto-filled)</label>
                  <div className="w-full px-3.5 py-2.5 rounded-xl bg-stone-950/80 border border-orange-500/25 text-stone-300 text-sm sm:text-xs">
                    {getProductCategory(productBaleCode, productCategory)}
                  </div>
                </div>

                {/* Cost Price */}
                <div>
                  <label className="block font-medium text-stone-300 mb-1">
                    Cost Price (Auto-filled)
                  </label>
                  <div className="w-full px-3.5 py-2.5 rounded-xl bg-stone-950/80 border border-orange-500/25 text-stone-300 text-sm sm:text-xs">
                    ₱{Number(productCostPrice || 0).toFixed(2)}
                  </div>
                </div>

                {/* Selling Price */}
                <div>
                  <label className="block font-medium text-stone-300 mb-1">Selling Price (₱) *</label>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    placeholder="1200"
                    value={productSellingPrice}
                    onChange={(e) =>
                      setProductSellingPrice(e.target.value === '' ? '' : Number(e.target.value))
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl bg-stone-950/80 border border-orange-500/25 text-stone-100 text-sm sm:text-xs font-mono focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 focus:outline-none transition-all duration-200"
                  />
                </div>

                {/* Available Quantity */}
                <div>
                  <label className="block font-medium text-stone-300 mb-1">Available Quantity *</label>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    required
                    placeholder="1"
                    value={productQty}
                    onChange={(e) =>
                      setProductQty(e.target.value === '' ? '' : Number(e.target.value))
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl bg-stone-950/80 border border-orange-500/25 text-stone-100 text-sm sm:text-xs font-mono focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 focus:outline-none transition-all duration-200"
                  />
                </div>

                {/* Size */}
                <div>
                  <label className="block font-medium text-stone-300 mb-1">Size</label>
                  <input
                    type="text"
                    placeholder="e.g. S, M, L, XL, 42 EU"
                    value={productSize}
                    onChange={(e) => setProductSize(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-stone-950/80 border border-orange-500/25 text-stone-100 text-sm sm:text-xs focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 focus:outline-none transition-all duration-200"
                  />
                </div>

                {/* Product Link */}
                <div>
                  <label className="block font-medium text-stone-300 mb-1">External Visit Link</label>
                  <input
                    type="url"
                    placeholder="https://instagram.com/p/... or FB page"
                    value={productLink}
                    onChange={(e) => setProductLink(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-stone-950/80 border border-orange-500/25 text-stone-100 text-sm sm:text-xs focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 focus:outline-none transition-all duration-200"
                  />
                </div>
              </div>

              {/* Image Upload & Description */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block font-medium text-stone-300 mb-1">Product Photos</label>
                  <div className="flex items-center justify-between gap-3">
                    <label className={`flex flex-1 items-center justify-center gap-2 rounded-xl border border-dashed border-orange-500/40 bg-stone-950 px-4 py-2.5 text-stone-300 transition ${
                      isProductSaving || productImageUrls.length + productImageFiles.length >= MAX_PRODUCT_IMAGES
                        ? 'cursor-not-allowed opacity-50'
                        : 'cursor-pointer hover:border-orange-500'
                    }`}>
                      <Upload className="h-4 w-4 text-orange-400" />
                      <span>Add Photos</span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                        multiple
                        onChange={handleProductImageUpload}
                        disabled={isProductSaving || productImageUrls.length + productImageFiles.length >= MAX_PRODUCT_IMAGES}
                        className="hidden"
                      />
                    </label>
                    <span className="shrink-0 text-[11px] text-stone-400">
                      {productImageUrls.length + productImageFiles.length}/{MAX_PRODUCT_IMAGES}
                    </span>
                  </div>
                  <p className="mt-1 text-[10px] text-stone-500">JPEG, PNG, WebP, GIF, or AVIF; up to 5 MB each.</p>
                  {(productImageUrls.length > 0 || productImagePreviews.length > 0) && (
                    <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
                      {productImageUrls.map((imageUrl, index) => (
                        <div key={`saved-${index}-${imageUrl}`} className="group relative aspect-square">
                          <img
                            src={imageUrl}
                            alt={`Product photo ${index + 1}`}
                            className="h-full w-full rounded-xl border border-orange-500/40 bg-stone-900 object-cover"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setProductImageUrls((previous) =>
                                previous.filter((_, imageIndex) => imageIndex !== index),
                              )
                            }
                            disabled={isProductSaving}
                            aria-label={`Remove product photo ${index + 1}`}
                            className="absolute right-1 top-1 rounded-full bg-stone-950/90 p-1 text-stone-200 transition hover:bg-red-700 disabled:opacity-50"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                      {productImagePreviews.map((previewUrl, index) => (
                        <div key={`pending-${index}`} className="group relative aspect-square">
                          <img
                            src={previewUrl}
                            alt={`New product photo ${index + 1}`}
                            className="h-full w-full rounded-xl border border-orange-500/40 bg-stone-900 object-cover"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setProductImageFiles((previous) =>
                                previous.filter((_, fileIndex) => fileIndex !== index),
                              )
                            }
                            disabled={isProductSaving}
                            aria-label={`Remove new product photo ${index + 1}`}
                            className="absolute right-1 top-1 rounded-full bg-stone-950/90 p-1 text-stone-200 transition hover:bg-red-700 disabled:opacity-50"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Product Description */}
                <div>
                  <label className="block font-medium text-stone-300 mb-1">Product Description</label>
                  <textarea
                    rows={2}
                    placeholder="Description, measurements, fabric details..."
                    value={productDesc}
                    onChange={(e) => setProductDesc(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl bg-stone-950/80 border border-orange-500/25 text-stone-100 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 focus:outline-none text-sm sm:text-xs transition-all duration-200"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isProductSaving}
                className="w-full sm:w-auto py-3 px-6 rounded-xl bg-gradient-to-r from-orange-600 to-amber-700 hover:from-orange-500 hover:to-amber-600 text-white font-bold text-xs shadow-md shadow-orange-600/30 transition cursor-pointer disabled:cursor-wait disabled:opacity-60"
              >
                {isProductSaving ? 'Saving Photos...' : editingProductId ? 'Update Product' : 'List Product'}
              </button>
            </form>
          </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setEditingProductId(null);
                setProductName('');
                setProductCategory('');
                setProductBaleCode('');
                setProductQty('');
                setProductSellingPrice('');
                setProductCostPrice('');
                setProductSize('M');
                setProductImageUrls([]);
                setProductImageFiles([]);
                setProductLink('');
                setProductDesc('');
                setIsProductFormOpen(true);
              }}
              className="w-full p-4 rounded-2xl glass-panel border border-orange-500/25 text-orange-300 hover:bg-stone-800/60 font-bold text-sm transition cursor-pointer"
            >
              + List New Product
            </button>
          )}

          {/* Database Table Below with Search Button */}
          <div className="p-4 sm:p-6 rounded-3xl glass-panel space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-orange-500/20">
              <div>
                <h3 className="text-base font-bold text-white">Product Inventory Database</h3>
                <span className="text-xs text-stone-400">{filteredProductsList.length} items found</span>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => setIsLogModalOpen(true)}
                  className="py-2.5 px-3.5 rounded-xl bg-orange-500/10 hover:bg-orange-500/20 text-orange-300 border border-orange-500/30 text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer shadow-sm shrink-0"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                  <span>Log Lost Item</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsViewLostModalOpen(true)}
                  className="py-2.5 px-3.5 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/30 text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer shadow-sm shrink-0"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>View Lost Items</span>
                </button>

                {/* Search button / input to find product */}
                <div className="relative w-full sm:w-72">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-stone-400" />
                  <input
                    type="search"
                    placeholder="Search product name, code, bale..."
                    value={productSearch}
                    onChange={(event) => setProductSearch(event.target.value)}
                    className="w-full pl-9 pr-4 py-2.5 sm:py-2 rounded-xl bg-stone-950/80 border border-orange-500/25 text-sm sm:text-xs text-stone-100 focus:outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-500/25 transition-all duration-200"
                  />
                </div>
              </div>
            </div>

            {filteredProductsList.length === 0 ? (
              <p className="text-center py-8 text-xs text-stone-400">
                No in-stock products found. Products with 0 pcs are hidden from this listing.
              </p>
            ) : (
              <>
                {/* Mobile Cards View (Visible on phones & small screens) */}
                <div className="block md:hidden space-y-3">
                  {visibleProducts.map((p) => {
                    const daysMissing = getProductMissingDays(p.id);

                    return (
                      <div
                        key={p.id}
                        className="p-4 rounded-2xl bg-stone-950/70 border border-orange-500/20 space-y-3"
                      >
                        <div className="flex items-start gap-3">
                          {p.imageUrl ? (
                            <img
                              src={p.imageUrl}
                              alt={p.name}
                              className="w-16 h-16 rounded-xl object-cover bg-stone-900 border border-stone-800 shrink-0"
                            />
                          ) : (
                            <div className="w-16 h-16 rounded-xl bg-stone-800 flex items-center justify-center text-[10px] text-stone-400 shrink-0">
                              No Pic
                            </div>
                          )}
                          <div className="flex-1 min-w-0">
                            <h4 className="font-bold text-white text-sm truncate">{p.name}</h4>
                            <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px]">
                              <span className="px-2 py-0.5 rounded-full bg-orange-500/20 text-orange-400 font-semibold">
                                {p.size || 'Free Size'}
                              </span>
                              <p className="font-bold text-orange-400 text-sm font-mono">{p.baleCode}</p>
                            </div>
                            <div>
                              <p className="text-white-100 text-xs font-mono">{p.category}</p>
                            </div>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-xs pt-1 border-t border-stone-800/80">
                          <div>
                            <span className="text-stone-400 block text-[10px]">Selling Price</span>
                            <span className="font-bold text-orange-400 text-sm font-mono">
                              ₱{p.sellingPrice.toLocaleString()}
                            </span>
                          </div>
                          <div>
                            <span className="text-stone-400 block text-[10px]">Available Stock</span>
                            <div className="flex flex-col items-start gap-1">
                              <span className="font-bold font-mono text-emerald-400">
                                {p.availableQuantity} pcs
                              </span>
                              {daysMissing > 0 && (
                                <span className="inline-flex items-center rounded-full border border-rose-500/30 bg-rose-950/60 px-2 py-0.5 text-[10px] font-semibold text-rose-300">
                                  {daysMissing} day{daysMissing === 1 ? '' : 's'} missing
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between pt-2 border-t border-stone-800/80">
                          <span className="text-[10px] font-mono text-stone-300 bg-stone-900/90 px-2 py-0.5 rounded border border-stone-800">
                            Code: {p.barcode}
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => startEditProduct(p)}
                              className="record-edit-action px-3 py-1.5 rounded-lg bg-stone-800 text-stone-200 text-xs font-semibold flex items-center gap-1 cursor-pointer transition hover:bg-stone-700"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDeleteTarget({
                                  type: 'product',
                                  id: p.id,
                                  title: 'Delete Product?',
                                  message: 'Are you sure you want to delete this product from inventory? If you clicked this by accident, click Cancel to keep it.',
                                  itemName: p.name,
                                  details: [
                                    { label: 'Item Code / Barcode', value: p.barcode },
                                    { label: 'Category', value: getProductCategory(p.baleCode || '', p.category) },
                                    { label: 'Selling Price', value: `₱${p.sellingPrice.toLocaleString()}` },
                                    { label: 'In Stock', value: `${p.availableQuantity} pcs` },
                                  ],
                                });
                              }}
                              className="record-delete-action px-3 py-1.5 rounded-lg bg-red-950/60 text-red-300 text-xs font-semibold flex items-center gap-1 border border-red-500/30 cursor-pointer transition hover:bg-red-900"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Full Table View (Visible on md and larger) */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-orange-500/20 text-stone-400 uppercase text-[11px]">
                        <th className="py-3 px-3">Image</th>
                        <th className="py-3 px-3">Product Name & Size</th>
                        <th className="py-3 px-3">Bale Code & Category</th>
                        <th className="py-3 px-3 text-right">Selling Price</th>
                        <th className="py-3 px-3 text-right">Cost Price</th>
                        <th className="py-3 px-3 text-center">Stock Quantity</th>
                        <th className="py-3 px-3 text-center">Item Code</th>
                        <th className="py-3 px-3 text-center">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-800 font-mono">
                      {visibleProducts.map((p) => {
                        const daysMissing = getProductMissingDays(p.id);

                        return (
                          <tr key={p.id} className="hover:bg-stone-800/40 transition">
                            <td className="py-3 px-3">
                              {p.imageUrl ? (
                                <img
                                  src={p.imageUrl}
                                  alt={p.name}
                                  className="w-12 h-12 rounded-xl object-cover bg-stone-900 border border-stone-800"
                                />
                              ) : (
                                <div className="w-12 h-12 rounded-xl bg-stone-800 flex items-center justify-center text-[10px] text-stone-400">
                                  No Pic
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-3 font-sans">
                              <p className="font-bold text-white">{p.name}</p>
                              <p className="text-[11px] text-orange-400">Size: {p.size || 'Free Size'}</p>
                            </td>
                            <td className="py-3 px-3 font-sans text-stone-300">
                              <p className="font-bold text-orange-400 text-sm font-mono">{p.baleCode}</p>
                              <p> {p.category}</p>
                            </td>
                            <td className="py-3 px-3 text-right font-bold text-orange-400">
                              ₱{p.sellingPrice.toLocaleString()}
                            </td>
                            <td className="py-3 px-3 text-right text-stone-400">
                              ₱{p.costPrice ? p.costPrice.toLocaleString() : '0'}
                            </td>
                            {/* STOCK QUANTITY AND IF MISSING */}
                            <td className="py-3 px-3 text-center font-bold text-white">
                              <div className="flex flex-col items-center gap-1.5">
                                <span className="rounded-full bg-emerald-950/80 px-2.5 py-1 text-xs text-emerald-300">
                                  {p.availableQuantity} pcs
                                </span>
                                {daysMissing > 0 && (
                                  <span className="inline-flex items-center rounded-full border border-rose-500/30 bg-rose-950/60 px-2 py-0.5 text-[10px] font-semibold text-rose-300">
                                    {daysMissing} day{daysMissing === 1 ? '' : 's'} missing
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-3 px-3 text-center font-mono text-[11px] text-orange-400 font-bold">
                              {p.barcode}
                            </td>

                            <td className="py-3 px-3 text-center">
                              <div className="flex items-center justify-center gap-1.5">
                                <button
                                  onClick={() => startEditProduct(p)}
                                  className="record-edit-action p-1.5 rounded-lg bg-stone-800 hover:bg-stone-700 text-stone-300 hover:text-white transition cursor-pointer"
                                  title="Edit Product"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDeleteTarget({
                                      type: 'product',
                                      id: p.id,
                                      title: 'Delete Product?',
                                      message: 'Are you sure you want to delete this product from inventory? If you clicked this by accident, click Cancel to keep it.',
                                      itemName: p.name,
                                      details: [
                                        { label: 'Item Code / Barcode', value: p.barcode },
                                        { label: 'Category', value: getProductCategory(p.baleCode || '', p.category) },
                                        { label: 'Selling Price', value: `₱${p.sellingPrice.toLocaleString()}` },
                                        { label: 'In Stock', value: `${p.availableQuantity} pcs` },
                                      ],
                                    });
                                  }}
                                  className="record-delete-action p-1.5 rounded-lg bg-red-950/60 hover:bg-red-900 text-red-300 hover:text-white border border-red-500/30 transition cursor-pointer"
                                  title="Delete Product"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <Pagination
                  totalItems={filteredProductsList.length}
                  currentPage={productPage}
                  onPageChange={setProductPage}
                />
              </>
            )}
          </div>
        </div>
      )}

      {/* Modal to Log Return, Damaged, or Lost with fast search & category filter */}
      <LogItemStatusModal
        isOpen={isLogModalOpen}
        onClose={() => setIsLogModalOpen(false)}
      />

      <ViewProductLostModal
        isOpen={isViewLostModalOpen}
        onClose={() => setIsViewLostModalOpen(false)}
      />

      {/* Confirmation Modal to prevent accidental deletions */}
      <ConfirmDeleteModal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        title={deleteTarget?.title || 'Are you sure you want to delete?'}
        message={deleteTarget?.message || 'If you clicked this by accident, click Cancel to keep it.'}
        itemName={deleteTarget?.itemName}
        itemDetails={deleteTarget?.details}
        isLoading={isDeleting}
      />
    </div>
  );
};
