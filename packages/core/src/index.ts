/**
 * packages/core — the pure domain: stock codes, cost, fees, pricing, the decision engine.
 * NO I/O. NO database. NO clock (all time is an input). NO `any`.
 */
export type { MarketplaceCode } from './marketplace.js';
export type { CostError, PriceError } from './errors.js';

export type { StockCode, StockCodeError } from './stock-code.js';
export { parseStockCode } from './stock-code.js';

export type { Fraction } from './fraction.js';
export { Fraction as FractionOps } from './fraction.js';

export type { BundleMember, CostCalculatorDeps } from './cost-calculator.js';
export { originalUnitCost, unitCost } from './cost-calculator.js';

export type { CargoBand, ExpenditureBand, FeeSettings } from './fee-model.js';
export {
  normalisedCargo,
  normalisedExpenditure,
  selectCargoBandIndex,
  selectExpenditureBandIndex,
  bandKey,
} from './fee-model.js';

export type {
  CampaignFinal,
  CampaignRatio,
  FloorPriceInput,
  NetProceedsInput,
  SolvePriceInput,
} from './price-calculator.js';
export { floorPrice, netProceeds, priceForNetProceeds, retentionFactor } from './price-calculator.js';

export type { ListingPriceOverrides, PolicyValidationError, RepricingPolicy } from './repricing/policy.js';
export { validateListingOverrides, validatePolicy } from './repricing/policy.js';

export type {
  BuyboxObservation,
  DecisionInput,
  DecisionReason,
  ListingSnapshot,
  OptimumContext,
  PendingSubmission,
  PriceDecision,
  RepricingPhase,
  RepricingState,
  UpdateBudget,
} from './repricing/types.js';

export { decide } from './repricing/engine.js';

export type {
  AlertEvaluation,
  AlertListingContext,
  AlertMatch,
  AlertOffer,
  AlertPredicate,
  AlertRule,
  AlertScopeType,
  AlertSubjectType,
  AlertThresholdType,
  PriceSource,
} from './alerts/rules.js';
export { alertKey, evaluateAlertRules } from './alerts/rules.js';

export type {
  SellerIdentityFacts,
  SellerPolicyIdentity,
  SellerPolicyResolution,
  SellerPolicyRule,
  SellerPolicyStatus,
  SellerPolicyVerdict,
} from './brand/seller-policy.js';
export { resolveSellerPolicy } from './brand/seller-policy.js';
export type { AvailabilityInput, AvailabilityIssue, AvailabilityOffer } from './brand/availability.js';
export { classifyAvailability, LOW_STOCK_THRESHOLD } from './brand/availability.js';
export type { BandRealism, BandRealismKind, RealismObservation } from './brand/band-realism.js';
export { assessBandRealism, BAND_REALISM_MIN_LOOKS } from './brand/band-realism.js';
export type {
  UnitSellerCard,
  UnitSellerCardState,
  UnitSellerOffer,
  UnitSellerRow,
  UnitSellerSummary,
  UnitSellerView,
} from './brand/unit-sellers.js';
export { buildUnitSellerView } from './brand/unit-sellers.js';

export type {
  AuditFinding,
  AuditFindingBasis,
  AuditFindingKind,
  AuditInput,
  AuditProductFacts,
  AuditReferenceViolation,
  AuditSellerFacts,
  AuditSubject,
  AuditThresholds,
  AuditWorstProduct,
} from './brand/audit-findings.js';
export { auditFindingOrder, deriveAuditFindings, DEFAULT_AUDIT_THRESHOLDS } from './brand/audit-findings.js';

export type {
  BandEvaluation,
  BandPriceSource,
  BandStatus,
  BandViolationKind,
  BandBasis,
  BrandPriceCheck,
  BrandPriceError,
  BrandPriceWarning,
  BrandProductPrices,
  BuyboxPrice,
  EffectiveBand,
} from './brand/band.js';
export {
  cardBand,
  checkBrandProductPrices,
  effectiveBand,
  evaluateBand,
  isValidUnitMultiplier,
  BRAND_PRICE_MAX_KURUS,
  BRAND_UNIT_MULTIPLIER_MAX,
  scaleToCard,
  unitPriceForDisplay,
} from './brand/band.js';
export type {
  BandLook,
  BandReconcilePlan,
  BandResolution,
  BandSeller,
  BandViolationToOpen,
  OpenBandViolation,
} from './brand/band-violations.js';
export { planBandReconcile, sameSeller } from './brand/band-violations.js';

export type {
  AmountCell,
  DesiCell,
  ExistingCard,
  ImportContext,
  ImportErrorCode,
  ImportMarketplace,
  ImportPlan,
  ImportRowError,
  ImportRowInput,
  ImportRowPlan,
  ImportWarningCode,
  KeyCandidateCard,
  LinkCell,
  PlannedFields,
  PlannedLink,
} from './brand/import-plan.js';
export { cardKey, foldName, planBrandProductImport, reimportKeyCards } from './brand/import-plan.js';
export { classifyBarcode, isValidGtin } from './brand/barcode.js';

export type {
  CommissionTier,
  DesiBand,
  SellerProfitEstimate,
  SellerProfitInput,
  SellerProfitMissing,
  SellerProfitResult,
  SellerProfitSettings,
} from './brand/seller-profit.js';
export { breakEvenPrice, desiBandFor, estimateSellerProfit, tierAt } from './brand/seller-profit.js';
export type { TariffLimits, TariffPeriod, TariffRowProblem } from './brand/commission-tariff.js';
export { buildCommissionTiers, parseTariffPeriod, tariffProductKey } from './brand/commission-tariff.js';
export type { BarcodeKind } from './brand/barcode.js';
