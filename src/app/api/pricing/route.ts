import { NextResponse } from "next/server";
import { getPricing } from "@/lib/db";
import { DEFAULT_PAPER_SIZE_PRICES, SEED_BW_PER_PAGE_PAISE, SEED_COLOR_PER_PAGE_PAISE, SEED_PHOTO_PRINT_PAISE } from "@/lib/pricing";
import type { PricingConfig } from "@/lib/types";

const FALLBACK_PRICING: PricingConfig = {
  bwPerPagePaise: SEED_BW_PER_PAGE_PAISE,
  colorPerPagePaise: SEED_COLOR_PER_PAGE_PAISE,
  photoPrintPaise: SEED_PHOTO_PRINT_PAISE,
  paperSizePrices: { ...DEFAULT_PAPER_SIZE_PRICES },
  enableColor: true,
  enableA3: true,
  enableSpiralBinding: true,
  enableCoverFile: false,
  enableBondPaper: false,
  duplexBwPerPagePaise: 100,
  spiralBindingPerPagePaise: 150,
  coverFilePaise: 1000,
  bondPaperPerPagePaise: 100,
  spiralBindingSlab1Paise: 2000,
  spiralBindingSlab2Paise: 2500,
  spiralBindingSlab3Paise: 3000,
  spiralBindingSlab4Paise: 4000,
  spiralBindingSlab5Paise: 5000,
  enableQueueExpiry: true,
  expiryMinutes: 1440,
  deliveryFeePaise: 0,
  freeDeliveryThresholdPaise: 20000,
  serviceArea: { enabled: false },
  acceptingOrders: true,
  orderOpenTime: "09:00",
  orderCloseTime: "13:00",
  orderOpenTime2: "16:30",
  orderCloseTime2: "20:30",
  orderDays: "1,2,3,4,5,6",
  deliveryOpenTime: "18:00",
  deliveryCloseTime: "20:30",
  deliveryDays: "1,2,3,4,5,6",
  pausedUntil: null,
  pauseNote: null,
  forcedOpenUntil: null,
};

export async function GET() {
  let pricing: PricingConfig;
  try {
    pricing = await getPricing();
  } catch (err) {
    console.warn("[/api/pricing] Using fallback pricing:", err instanceof Error ? err.message : err);
    pricing = FALLBACK_PRICING;
  }

  return NextResponse.json({
    ...pricing,
    shopName: (process.env.SHOP_NAME ?? "Print Shop").trim(),
    shopReviewUrl: (process.env.SHOP_REVIEW_URL ?? "").trim(),
  });
}
