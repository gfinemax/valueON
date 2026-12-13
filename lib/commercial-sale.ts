import type { CommercialSale } from "@/types";

export const commercialDefaults: CommercialSale = {
  areaM2: 404.6,
  pricePerPyung: 28_600_000,
  buildingPercent: 50,
  vatPercent: 10,
  feePercent: 3,
  deductFees: true,
  enabled: true,
};

export const commercialId = "calculated-commercial-sale";
export const commercialName = "근린생활시설 분양수입";

export function calculateCommercialSale(settings: CommercialSale = commercialDefaults) {
  const { areaM2, pricePerPyung, buildingPercent, vatPercent, feePercent, deductFees, enabled } = settings;
  const area = areaM2 * 0.3025;
  // The price includes VAT. Round monetary amounts to won, not the area shown in the UI.
  const gross = Math.round(area * pricePerPyung);
  const vat = Math.round(gross * buildingPercent / 100 * vatPercent / (100 + vatPercent));
  const fee = Math.round(gross * feePercent / 100);
  const afterVat = gross - vat;
  const net = afterVat - (deductFees ? fee : 0);
  const valid = areaM2 > 0 && pricePerPyung > 0 && Number.isSafeInteger(gross) && gross > 0 &&
    [buildingPercent, vatPercent, feePercent].every(n => n >= 0 && n <= 100) && net >= 0;
  return { area, gross, vat, fee, afterVat, net, valid, applied: valid && enabled ? net : 0 };
}
