import { NextRequest, NextResponse } from "next/server";
import { getPricing, updatePricing } from "@/lib/db";
import { requireAdminResponse } from "@/lib/security";
import { parsePaperSizePrices } from "@/lib/pricing";

export async function GET() {
  const unauthorized = await requireAdminResponse();
  if (unauthorized) return unauthorized;
  return NextResponse.json(await getPricing());
}

export async function PUT(request: NextRequest) {
  try {
    const unauthorized = await requireAdminResponse();
    if (unauthorized) return unauthorized;
    const body = await request.json();
    const required = [
      "bwPerPagePaise", "colorPerPagePaise", "photoPrintPaise",
      "duplexBwPerPagePaise", "spiralBindingPerPagePaise",
      "coverFilePaise", "bondPaperPerPagePaise", "spiralBindingSlab1Paise", "spiralBindingSlab2Paise",
      "spiralBindingSlab3Paise", "spiralBindingSlab4Paise", "spiralBindingSlab5Paise", "expiryMinutes", "deliveryFeePaise",
      "freeDeliveryThresholdPaise"
    ];
    for (const key of required) {
      if (typeof body[key] !== "number" || body[key] < 0) {
        return NextResponse.json({ error: `Invalid pricing field: ${key}` }, { status: 400 });
      }
    }

    const currentPricing = await getPricing();
    const paperSizePrices = body.paperSizePrices !== undefined
      ? parsePaperSizePrices(body.paperSizePrices)
      : currentPricing.paperSizePrices;
    const enableColor = typeof body.enableColor === "boolean" ? body.enableColor : currentPricing.enableColor;
    const enableA3 = typeof body.enableA3 === "boolean" ? body.enableA3 : currentPricing.enableA3;
    const enableSpiralBinding = typeof body.enableSpiralBinding === "boolean" ? body.enableSpiralBinding : currentPricing.enableSpiralBinding;
    const enableCoverFile = typeof body.enableCoverFile === "boolean" ? body.enableCoverFile : currentPricing.enableCoverFile;
    const enableBondPaper = typeof body.enableBondPaper === "boolean" ? body.enableBondPaper : currentPricing.enableBondPaper;
    const enableQueueExpiry = typeof body.enableQueueExpiry === "boolean" ? body.enableQueueExpiry : currentPricing.enableQueueExpiry;

    const serviceArea = body.serviceArea !== undefined ? body.serviceArea : currentPricing.serviceArea;

    const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
    let orderOpenTime = currentPricing.orderOpenTime;
    let orderCloseTime = currentPricing.orderCloseTime;
    if (body.orderOpenTime !== undefined || body.orderCloseTime !== undefined) {
      const open = body.orderOpenTime ?? null;
      const close = body.orderCloseTime ?? null;
      if ((open && !timePattern.test(open)) || (close && !timePattern.test(close))) {
        return NextResponse.json({ error: "Order hours must be in HH:MM format." }, { status: 400 });
      }
      if ((open && !close) || (!open && close)) {
        return NextResponse.json({ error: "Set both an opening and closing time, or clear both." }, { status: 400 });
      }
      orderOpenTime = open;
      orderCloseTime = close;
    }
    let orderOpenTime2 = currentPricing.orderOpenTime2;
    let orderCloseTime2 = currentPricing.orderCloseTime2;
    if (body.orderOpenTime2 !== undefined || body.orderCloseTime2 !== undefined) {
      const open = body.orderOpenTime2 ?? null;
      const close = body.orderCloseTime2 ?? null;
      if ((open && !timePattern.test(open)) || (close && !timePattern.test(close))) {
        return NextResponse.json({ error: "Order hours must be in HH:MM format." }, { status: 400 });
      }
      if ((open && !close) || (!open && close)) {
        return NextResponse.json({ error: "Set both a start and end time for the second window, or clear both." }, { status: 400 });
      }
      orderOpenTime2 = open;
      orderCloseTime2 = close;
    }
    let orderDays = currentPricing.orderDays;
    if (body.orderDays !== undefined) {
      const days = body.orderDays;
      if (days !== null && (typeof days !== "string" || !/^[1-7](,[1-7]){0,6}$/.test(days))) {
        return NextResponse.json({ error: "Order days must be comma-separated weekdays 1-7." }, { status: 400 });
      }
      orderDays = days;
    }

    const acceptingOrders = typeof body.acceptingOrders === "boolean" ? body.acceptingOrders : currentPricing.acceptingOrders;

    let deliveryOpenTime = currentPricing.deliveryOpenTime;
    let deliveryCloseTime = currentPricing.deliveryCloseTime;
    let deliveryDays = currentPricing.deliveryDays;
    if (body.deliveryOpenTime !== undefined || body.deliveryCloseTime !== undefined) {
      const open = body.deliveryOpenTime ?? null;
      const close = body.deliveryCloseTime ?? null;
      if ((open && !timePattern.test(open)) || (close && !timePattern.test(close))) {
        return NextResponse.json({ error: "Delivery hours must be in HH:MM format." }, { status: 400 });
      }
      if ((open && !close) || (!open && close)) {
        return NextResponse.json({ error: "Set both a delivery start and end time, or clear both." }, { status: 400 });
      }
      deliveryOpenTime = open;
      deliveryCloseTime = close;
    }
    if (body.deliveryDays !== undefined) {
      const days = body.deliveryDays;
      if (days !== null && (typeof days !== "string" || !/^[1-7](,[1-7]){0,6}$/.test(days))) {
        return NextResponse.json({ error: "Delivery days must be comma-separated weekdays 1-7." }, { status: 400 });
      }
      deliveryDays = days;
    }

    await updatePricing({
      bwPerPagePaise: body.bwPerPagePaise,
      colorPerPagePaise: body.colorPerPagePaise,
      photoPrintPaise: body.photoPrintPaise,
      paperSizePrices,
      enableColor,
      enableA3,
      enableSpiralBinding,
      enableCoverFile,
      enableBondPaper,
      duplexBwPerPagePaise: body.duplexBwPerPagePaise,
      spiralBindingPerPagePaise: body.spiralBindingPerPagePaise,
      coverFilePaise: body.coverFilePaise,
      bondPaperPerPagePaise: body.bondPaperPerPagePaise,
      spiralBindingSlab1Paise: body.spiralBindingSlab1Paise,
      spiralBindingSlab2Paise: body.spiralBindingSlab2Paise,
      spiralBindingSlab3Paise: body.spiralBindingSlab3Paise,
      spiralBindingSlab4Paise: body.spiralBindingSlab4Paise,
      spiralBindingSlab5Paise: body.spiralBindingSlab5Paise,
      enableQueueExpiry,
      expiryMinutes: body.expiryMinutes,
      deliveryFeePaise: body.deliveryFeePaise,
      freeDeliveryThresholdPaise: body.freeDeliveryThresholdPaise,
      serviceArea,
      acceptingOrders,
      orderOpenTime,
      orderCloseTime,
      orderOpenTime2,
      orderCloseTime2,
      orderDays,
      deliveryOpenTime,
      deliveryCloseTime,
      deliveryDays,
      // The pricing panel never touches the timed pause / forced open — preserve them.
      pausedUntil: currentPricing.pausedUntil,
      pauseNote: currentPricing.pauseNote,
      forcedOpenUntil: currentPricing.forcedOpenUntil
    });

    return NextResponse.json(await getPricing());
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Update failed" }, { status: 400 });
  }
}
