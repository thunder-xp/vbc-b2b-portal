import { projectRepeatCheck } from '@/src/modules/orders/services/repeat-preview';
import source from './.cache/products.json';
import { resolveWorkspaceCapabilities } from '@/src/modules/partner-cabinet/services/workspace-capability.service';
export const locale = document.documentElement.lang,
  ro = locale === 'ro';
export const tr = (ru, rom) => (ro ? rom : ru);
export const project = tr('Система видеонаблюдения — офис', 'Sistem de supraveghere video — birou');
export const id = (n) => '11111111-1111-4111-8111-' + String(n).padStart(12, '0');
export const capabilities = resolveWorkspaceCapabilities(
  new Set(
    'catalog.view orders.manage documents.view_company finance.view finance.view_company stock.view estimates.view estimates.manage pricing.partner_price.view pricing.retail_price.view purchasing_lists.view purchasing_lists.manage campaigns.view service.view knowledge.view'.split(
      ' ',
    ),
  ),
);
export const date = '2026-12-24T10:00:00Z',
  today = '2026-12-24';
export const money = (n) => new Intl.NumberFormat(ro ? 'ro-RO' : 'ru-RU').format(n) + ' MDL';
export const price = (n) => ({
  amount: n,
  currencyCode: 'MDL',
  formattedAmount: money(n),
  lastUpdatedAt: date,
});
export const products = source.map(([sku, name, n, qty], i) => ({
  id: id(i + 1),
  sku,
  name: i === 4 ? tr('Коннектор RJ-45', name) : name,
  slug: name.toLowerCase().replaceAll(' ', '-'),
  imageUrl: '/assets/' + sku + '.webp',
  qty,
  n,
  category: {
    id: id(i + 11),
    slug: 'demo-' + i,
    name: [
      tr('IP-камеры', 'Camere IP'),
      tr('Видеорегистраторы', 'Înregistratoare video'),
      tr('Коммутаторы PoE', 'Switch-uri PoE'),
      tr('Жёсткие диски', 'Discuri fixe'),
      tr('Аксессуары', 'Accesorii'),
      tr('IP-камеры', 'Camere IP'),
    ][i],
  },
  brand: { name: i === 3 ? 'Seagate' : 'Dahua' },
  images: [],
  keyCharacteristics: [],
  attributes: [],
  specifications: [],
  technicalDocuments: [],
  variants: [],
  merchandisingLabels: [],
  shortDescription:
    i === 0
      ? tr(
          'IP-камера Dahua • 4 Мп • Smart Dual Light • PoE',
          'Cameră IP Dahua • 4 MP • Smart Dual Light • PoE',
        )
      : name,
}));
export const views = Object.fromEntries(
  products.map((p, i) => [
    p.id,
    {
      productId: p.id,
      partnerPrice: price(p.n),
      partnerCheckoutPriceMdl: price(p.n),
      partnerPriceMdl: price(p.n),
      commercialOpportunity: {
        formattedGrossProfitMdl: money(Math.round(p.n * 0.25)),
        formattedMarkup: '25 %',
      },
      retailPrice: price(Math.round(p.n * 1.25)),
      msrpPriceUsd: i === 0 ? { amount: 68, currencyCode: 'USD', formattedAmount: '68 USD' } : null,
      stock: {
        status: 'in_stock',
        label: tr('В наличии', 'În stoc'),
        exactAvailableQuantity: [28, 12, 16, 24, 500, 18][i],
        exactPhysicalQuantity: 28,
        exactReservedQuantity: 0,
        exactIncomingQuantity: 10,
        expectedArrival: { expectedDate: '2027-01-08', expectedQuantity: 10 },
        lastUpdatedAt: date,
      },
    },
  ]),
);
export const picks = products.map((product) => ({ product, commercialView: views[product.id] }));
export const names = ro ? ['Birou', 'Depozit', 'Casă particulară'] : ['Офис', 'Склад', 'Частный дом'];
const initial = {
  active: 0,
  sets: [
    [0, 1, 1, 1, 10],
    [0, 1, 1, 1, 8, 4],
    [2, 1, 1, 1, 6],
  ],
};
export const state = JSON.parse(sessionStorage.getItem('demo') || 'null') || initial;
export const persist = () => sessionStorage.setItem('demo', JSON.stringify(state));
export function workspace() {
  const carts = state.sets.map((set, j) => {
    const lines = products.flatMap((p, i) =>
      set[i]
        ? [
            {
              id: id(70 + i),
              productId: p.id,
              sku: p.sku,
              productName: p.name,
              imageUrl: p.imageUrl,
              slug: p.slug,
              quantity: set[i],
              catalogVisible: true,
              availabilityGroup: 'available',
              partnerUnitPrice: money(p.n),
              partnerLineTotal: money(p.n * set[i]),
              value: p.n * set[i],
              retailUnitPrice: null,
              retailLineTotal: null,
            },
          ]
        : [],
    );
    if (j === 1) lines.unshift(lines.pop());
    const n = lines.reduce((s, l) => s + l.value, 0);
    return {
      id: id(50 + j),
      name: names[j],
      lines,
      positionCount: lines.length,
      totalUnitCount: set.reduce((a, b) => a + b, 0),
      total: money(n),
      reconciliationLock: null,
      onlinePaymentPreflightEligible: true,
      checkoutOptions: {
        paymentMethods: [
          { value: 'cashless', enabled: true },
          { value: 'cash', enabled: true },
        ],
      },
      intentVersion: 1,
      commercialMode: 'full',
      canCheckout: false,
      isMain: j === 0,
      submitting: false,
    };
  });
  return {
    activeCartId: carts[state.active].id,
    carts,
    activeCart: carts[state.active],
    canManage: true,
    canCreate: true,
  };
}
export const context = {
  capabilities,
  locale,
  companyName: 'DEMO INSTALL SRL',
  userDisplayName: 'Demo',
  companyId: id(100),
  userId: id(101),
  accessState: 'active',
  selectionScope: 'offline-' + locale,
  navigation: capabilities.navigation,
  productCard: capabilities.productCard,
  cartWorkspace: workspace(),
  cartItemCount: workspace().activeCart.totalUnitCount,
  canAddSelectionToCart: true,
  canCreateEstimateFromSelection: true,
  notificationSummary: { items: [], unreadCount: 0 },
  quickActions: [{ key: 'quick_product_selection', href: '/cabinet/quick-order' }],
};
const credit = {
  currency: 'MDL',
  limitCurrency: 'MDL',
  debt: 12400,
  limit: 80000,
  used: 12400,
  available: 67600,
  advance: 0,
  overdue: 0,
  overLimit: 0,
  contractCount: 1,
  utilizationPercent: 15.5,
  nextPaymentAmount: 12400,
  nextPaymentDueDate: '2027-01-08',
};
export const home = {
  capabilities,
  viewer: context,
  discoveryProducts: picks,
  reorderProducts: picks.slice(1),
  specialOfferProducts: picks.slice(0, 3),
  attentionItems: [],
  continuationItems: [{ id: id(80), title: project, kind: 'estimate', href: '/cabinet/estimates/' + id(80) }],
  estimateSalesOpportunities: [
    {
      estimateNumber: 'DEMO-2026-025',
      type: 'ready_to_send',
      action: 'open_and_send',
      href: '/cabinet/estimates/' + id(80),
    },
  ],
  orderSummary: { active: 3, confirmed: 2, attention: 0, portalProcessing: 1, recent: [] },
  shipmentSummary: { items: [] },
  salesAnalytics: { series: [], periodStart: '2026-11-25', periodEnd: today },
  financeControl: { currencies: [credit], synchronizedAt: date, creditConfirmed: true },
};
export const historyPage = {
  categories: [],
  totalCount: 6,
  allCount: 6,
  items: products.map((p, i) => ({
    ...p,
    commercialView: views[p.id],
    lineId: id(60 + i),
    orderId: id(40 + i),
    purchaseCount: 6 - i,
    totalQuantity: 12 - i,
    lastQuantity: p.qty,
    lastPurchasedAt: date,
    current: {
      ...p,
      productId: p.id,
      price: money(p.n),
      canRepeat: true,
      canWatch: false,
      analogs: [],
      alternatives: [],
      availableQuantity: 24,
      stock: views[p.id].stock,
    },
  })),
};
export function action(key, ...args) {
  const ok = (data) => ({ success: true, data, message: '' });
  switch (key) {
    case 'recordBehaviorEventAction':
    case 'recordBehaviorEventsAction':
      return Promise.resolve(ok(null));
    case 'listPartnerOrderHistoryAction':
      return ok({
        from: '2026-11-24',
        to: today,
        page: 1,
        totalPages: 1,
        search: '',
        filter: 'all',
        total: 3,
        pageSize: 20,
        freshness: { updatedAt: date },
        orders: names.map((projectName, i) => ({
          id: id(40 + i),
          primaryLabel: 'DEMO-00' + (3 - i),
          projectName,
          documentDate: today,
          documentTotal: money([12400, 4820, 8640][i]),
          positionCount: 5,
          totalUnitCount: 17,
          documentCount: 1,
          lastSynchronizedAt: date,
          statusCode: i ? 'completed' : 'open',
          canRepeat: true,
        })),
      });
    case 'listPartnerDocumentsAction':
      if (args[0].section === 'accounting') return ok({ items: [], totalCount: 0 });
      return ok({
        page: 1,
        totalPages: 1,
        pageSize: 10,
        totalCount: 3,
        items: names.map((n, i) => ({
          id: id(110 + i),
          isCurrent: true,
          documentType: 'fiscal_invoice',
          title: tr('Накладная', 'Factură fiscală') + ' · ' + n,
          documentNumber: 'DEMO-00' + (3 - i),
          issueDate: today,
          version: 1,
          languageCode: locale,
          products: [],
          orders: [],
          status: 'available',
          fileName: 'demo.pdf',
          fileSize: null,
        })),
      });
    case 'getFinanceOverviewAction':
      return ok({
        synchronizedAt: date,
        contracts: [
          {
            id: id(120),
            contractName: 'DEMO INSTALL SRL',
            balanceType: 'receivable',
            absoluteDisplayAmount: 12400,
            currencyCode: 'MDL',
          },
        ],
        summaries: [{ currencyCode: 'MDL', receivableTotal: 12400, advanceTotal: 0 }],
        paymentCalendar: {
          freshness: 'FINANCE_DATA_FRESH',
          summaries: [{ ...credit, outstanding: 12400 }],
          current: [
            {
              id: id(121),
              timing: 'upcoming',
              orderNumber: 'DEMO-003',
              daysFromDue: 15,
              dueDate: credit.nextPaymentDueDate,
              remainingAmount: 12400,
              paidAmount: 0,
              plannedAmount: 12400,
              currency: 'MDL',
              paymentStatus: 'OPEN',
            },
          ],
          settled: [],
          unavailableCount: 0,
        },
      });
    case 'withRoutePerformance':
      return args[1]();
    case 'getPartnerLocale':
      return locale;
    case 'getWorkspaceHomeAction':
      return ok(home);
    case 'getPartnerWorkspaceContextAction':
      return ok(context);
    case 'repeatBatchAction': {
      if (args[3] !== 'review') throw Error('Read-only review');
      const rows = action('inspectRepeatSelection', ...args).review.map((row) => ({
        ...row,
        sku: products.find((p) => p.id === row.id).sku,
        problem: null,
      }));
      return { state: 'review', rows, intent: { key: 'offline', proof: null } };
    }
    case 'inspectRepeatSelection': {
      const existing = workspace().activeCart.lines.map((l) => ({
        product_id: l.productId,
        quantity: l.quantity,
      }));
      const current = new Map(
        products.map((p) => [
          p.id,
          {
            productId: p.id,
            price: money(p.n),
            commercialView: views[p.id],
            stock: views[p.id].stock.exactAvailableQuantity,
            status: 'available',
          },
        ]),
      );
      return {
        existing,
        review: args[3] ? projectRepeatCheck(args[2], existing, current, capabilities.productCard) : null,
      };
    }
    case 'listMyPurchasedProductsAction':
      return ok(historyPage);
    case 'getCartAction':
      return ok(workspace().activeCart);
    case 'getCartWorkspaceAction':
      return ok(workspace());
    case 'selectProjectCartAction': {
      const i = workspace().carts.findIndex((c) => c.id === args[0]);
      if (i < 0) throw Error('unknown cart');
      state.active = i;
      persist();
      return ok(workspace());
    }
    case 'addToCartAction': {
      const i = products.findIndex((p) => p.id === args[0]);
      if (i < 0) throw Error('unknown product');
      const set = state.sets[state.active];
      set[i] = (set[i] || 0) + args[1];
      persist();
      return ok(workspace().activeCart.totalUnitCount);
    }
    case 'maibConfigurationSummary':
      return { ready: true };
    case 'listFavoriteProductIdsAction':
      return ok([]);
    case 'listEstimateCurrenciesAction':
      return ok(['MDL']);
    case 'getEstimateProposalPreviewAction':
      return ok({
        estimateId: id(80),
        proposal: proposal(),
        templates: [],
        estimateRevision: estimate().revision,
        canEditProposalPresentation: false,
      });
    case 'createEstimateFromCartAction':
      state.project = args[0];
      state.lines = [0, 1, 1, 1, 10];
      persist();
      return ok({ estimateId: id(80) });
    case 'searchEstimateProductsAction':
      return ok({
        products: search(args[0].search).map((p) => ({
          ...p,
          partnerPrice: money(p.n),
          stockStatus: 'in_stock',
          availableQuantity: 28,
        })),
      });
    case 'addEstimateProductsAction':
    case 'addEstimateServicesAction': {
      const l = args[2][0],
        i = l.serviceId ? 5 : products.findIndex((p) => p.id === l.productId);
      state.lines ??= [];
      state.lines[i] = l.quantity;
      persist();
      return ok(estimate());
    }
    case 'saveEstimateCommercialAction': {
      const row = args[1].lines.find((l) => l.id === id(200));
      if (row) state.markup = row.pricingMode === 'markup' ? Number(row.pricingInputValue) : 0;
      persist();
      return ok(estimate());
    }
    case 'createEstimateAction':
      state.project = args[0].name;
      persist();
      return ok({ id: id(80) });
    default:
      throw Error('Unsupported offline action ' + String(key));
  }
}
export function search(q) {
  const terms = q.toLowerCase().split(/\s+/);
  return products
    .filter((p) =>
      terms.every((t) =>
        [p.name, p.shortDescription, p.brand.name, p.sku].join(' ').toLowerCase().includes(t),
      ),
    )
    .map((p) => ({ ...p, brand: p.brand.name, commercialView: views[p.id] }));
}
export const services = [
  {
    id: id(160),
    name: tr('Монтаж видеокамеры', 'Instalare cameră video'),
    workSectionKey: 'installation_works',
    defaultSellingPrice: 350,
    category: '',
  },
];
export const workflow = {
  estimateId: id(80),
  estimateStatus: 'draft',
  lifecycleStatus: 'draft',
  emailDeliveryAvailable: false,
  guidedState: { state: 'draft', secondaryActions: ['duplicate'] },
  draftReadiness: { state: 'prepare_proposal', primaryAction: 'prepare_proposal', ready: true, checks: [] },
  permissions: { canManage: true, canSend: false },
  versions: [],
  readiness: { ready: true, checks: [] },
};
export function estimate() {
  const sections = ['equipment', 'installation_materials', 'installation_works', 'commissioning_works'].map(
    (systemKey, i) => ({
      id: id(130 + i),
      systemKey,
      name: tr(
        ['Оборудование', 'Монтажные материалы', 'Монтажные работы', 'Пусконаладочные работы'][i],
        ['Echipamente', 'Materiale de instalare', 'Lucrări de instalare', 'Punere în funcțiune'][i],
      ),
      sortOrder: i,
      showSubtotal: true,
      discountPercent: 0,
      subtotal: 0,
      discountAmount: 0,
      total: 0,
    }),
  );
  const lines = (state.lines || []).flatMap((quantity, i) => {
    if (!quantity) return [];
    const service = i === 5,
      p = service ? { ...services[0], n: 350 } : products[i],
      section = sections[service ? 2 : i === 4 ? 1 : 0];
    const markupPercent = i === 0 ? state.markup || 0 : 0,
      n = (p.n * (100 + markupPercent)) / 100;
    section.subtotal += n * quantity;
    section.total = section.subtotal;
    return [
      {
        id: id(200 + i),
        sectionId: section.id,
        lineType: service ? 'service' : 'product',
        productId: service ? null : p.id,
        serviceId: service ? p.id : null,
        productName: p.name,
        productSlug: p.slug,
        position: i + 1,
        sku: p.sku,
        description: p.name,
        quantity,
        unit: 'pcs',
        unitLabel: tr('шт.', 'buc.'),
        sourcePrice: money(p.n),
        sourceCurrencyCode: 'MDL',
        sourceSnapshotAt: date,
        pricingMode: markupPercent ? 'markup' : 'direct',
        pricingInputValue: markupPercent || n,
        internalCostUnitPrice: null,
        convertedCostUnitPrice: p.n,
        exchangeRate: 1,
        exchangeRateEffectiveDate: today,
        lineDiscountPercent: 0,
        markupPercent,
        marginPercent: (100 * markupPercent) / (100 + markupPercent),
        sellingUnitPrice: n,
        formattedSellingUnitPrice: money(n),
        lineTotal: money(n * quantity),
        imageUrl: p.imageUrl,
        currentStockStatus: 'in_stock',
        currentAvailableQuantity: 28,
        currentPartnerPrice: money(p.n),
      },
    ];
  });
  const total = sections.reduce((s, l) => s + l.total, 0);
  return {
    id: id(80),
    estimateNumber: 'DEMO-2026-026',
    name: state.project,
    projectName: state.project,
    currencyCode: 'MDL',
    currencyRate: 1,
    currencyRateEffectiveDate: today,
    validityDays: 14,
    globalDiscountPercent: 0,
    vatMode: 'none',
    vatRatePercent: 0,
    status: 'draft',
    lifecycleStatus: 'draft',
    revision: lines.length + 1,
    updatedAt: date,
    total: money(total),
    totals: {
      subtotal: total,
      lineDiscountTotal: 0,
      sectionDiscountTotal: 0,
      globalDiscountAmount: 0,
      chargesTotal: 0,
      vatAmount: 0,
      totalExcludingVat: total,
      finalTotal: total,
      grossProfit: 0,
      overallMarginPercent: 0,
    },
    hasIncompletePricing: false,
    itemCount: lines.length,
    lines,
    sections,
    charges: [],
  };
}
export function proposal() {
  const a = estimate(),
    total = a.totals.finalTotal;
  return {
    schemaVersion: '2026-12-13-v7',
    estimateNumber: a.estimateNumber,
    generatedForDate: today,
    validUntilDate: '2027-01-07',
    projectName: a.projectName,
    currencyCode: 'MDL',
    vatMode: 'none',
    vatRatePercent: 0,
    settings: {
      locale,
      title: tr('Коммерческое предложение', 'Ofertă comercială'),
      introduction: '',
      senderDisplayName: '',
      showTerms: false,
      showSku: true,
      showProductName: true,
      showUnitPrice: true,
      showSectionSubtotals: true,
      showHeadingGreeting: true,
      showVatBreakdown: false,
    },
    branding: { companyName: context.companyName },
    sections: a.sections
      .filter((s) => s.total)
      .map((s) => ({
        name: s.name,
        subtotal: s.total,
        lines: a.lines
          .filter((l) => l.sectionId === s.id)
          .map((l) => ({
            position: l.position,
            lineType: l.lineType,
            productName: l.productName,
            description: l.description,
            sku: l.sku,
            quantity: l.quantity,
            unitLabel: l.unitLabel,
            unitPrice: l.sellingUnitPrice,
            lineDiscountPercent: 0,
            lineTotal: l.sellingUnitPrice * l.quantity,
          })),
      })),
    charges: [],
    totals: { subtotal: total, discounts: 0, charges: 0, totalExcludingVat: total, vat: 0, total },
  };
}
