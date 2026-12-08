"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.splitAmountMinor = splitAmountMinor;
exports.assertDiscountWithinLimit = assertDiscountWithinLimit;
exports.isDiscountApprovalPinValid = isDiscountApprovalPinValid;
exports.clearKnownDefaultMasterPin = clearKnownDefaultMasterPin;
exports.calculateSaleTotals = calculateSaleTotals;
exports.weightedAverageCost = weightedAverageCost;
exports.proratedRefundMinor = proratedRefundMinor;
exports.calculateNetProfitMinor = calculateNetProfitMinor;
function splitAmountMinor(totalMinor, count) {
    if (!Number.isSafeInteger(totalMinor) || totalMinor < 0 || !Number.isInteger(count) || count < 2 || count > 50 || totalMinor < count)
        throw new Error('عدد الأشخاص أو إجمالي التقسيم غير صالح');
    const base = Math.floor(totalMinor / count);
    const remainder = totalMinor - base * count;
    return Array.from({ length: count }, (_, index) => base + (index < remainder ? 1 : 0));
}
function assertDiscountWithinLimit(discount, subtotal, limitPercent) {
    if (![discount, subtotal, limitPercent].every(Number.isFinite) || discount < 0 || subtotal < 0 || limitPercent < 0 || limitPercent > 100)
        throw new Error('حد الخصم غير صالح');
    if (discount > subtotal * limitPercent / 100 + 0.000001)
        throw new Error(`تجاوز الخصم الحد المسموح (${limitPercent}٪)؛ يلزم اعتماد المدير`);
}
function isDiscountApprovalPinValid(pin, passwordHash, verify) {
    if (!pin || !passwordHash)
        return false;
    try {
        return verify(pin, passwordHash);
    }
    catch {
        return false;
    }
}
function clearKnownDefaultMasterPin(passwordHash, verify) {
    try {
        return verify('1234', passwordHash);
    }
    catch {
        return false;
    }
}
/** Monetary values use integer piastres. Tax is applied after service to the discounted base. */
function calculateSaleTotals(lines, discountMinor, serviceRate, taxRate) {
    if (lines.some((line) => !Number.isFinite(line.quantity) || line.quantity <= 0 || !Number.isSafeInteger(line.unitPriceMinor) || line.unitPriceMinor < 0))
        throw new Error('بنود البيع غير صالحة');
    const subtotalMinor = lines.reduce((sum, line) => sum + Math.round(line.unitPriceMinor * line.quantity), 0);
    const appliedDiscountMinor = Math.min(subtotalMinor, Math.max(0, Math.round(discountMinor)));
    const discountedMinor = subtotalMinor - appliedDiscountMinor;
    const serviceMinor = Math.round(discountedMinor * serviceRate / 100);
    const taxMinor = Math.round((discountedMinor + serviceMinor) * taxRate / 100);
    return { subtotalMinor, discountMinor: appliedDiscountMinor, serviceMinor, taxMinor, totalMinor: discountedMinor + serviceMinor + taxMinor };
}
function weightedAverageCost(oldQuantity, oldCostMinor, addedQuantity, addedCostMinor) {
    if (oldQuantity < 0 || addedQuantity < 0 || oldCostMinor < 0 || addedCostMinor < 0)
        throw new Error('بيانات التكلفة أو الرصيد غير صالحة');
    const total = oldQuantity + addedQuantity;
    return total === 0 ? 0 : Math.round((oldQuantity * oldCostMinor + addedQuantity * addedCostMinor) / total);
}
function proratedRefundMinor(lineAmountMinor, quantity, paidMinor, subtotalMinor) {
    if (lineAmountMinor < 0 || quantity <= 0 || paidMinor < 0 || subtotalMinor <= 0)
        throw new Error('بيانات المرتجع غير صالحة');
    return Math.round(lineAmountMinor * paidMinor / subtotalMinor);
}
function calculateNetProfitMinor(input) {
    const values = Object.values(input);
    if (values.some((value) => !Number.isSafeInteger(value) || value < 0))
        throw new Error('مدخلات تقرير الأرباح غير صالحة');
    return input.salesMinor - input.refundsMinor - input.taxAndServiceMinor - input.costOfGoodsMinor + input.returnedCostMinor - input.expensesMinor;
}
