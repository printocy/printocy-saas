import { NextRequest, NextResponse } from "next/server";
import { getAgentConfig, getAgentUpdateState, updateAgentConfig } from "@/lib/db";
import { requireAdminResponse } from "@/lib/security";

const HEALTHY_WINDOW_MS = 5 * 60 * 1000;

export async function GET() {
  const unauthorized = await requireAdminResponse();
  if (unauthorized) return unauthorized;
  const [config, updateState] = await Promise.all([
    getAgentConfig(),
    getAgentUpdateState().catch(() => null),
  ]);
  const healthyAt = updateState?.agentHealthyAt ? new Date(updateState.agentHealthyAt).getTime() : NaN;
  const agentHealthy = Number.isFinite(healthyAt) && Date.now() - healthyAt < HEALTHY_WINDOW_MS;
  return NextResponse.json({
    bwPrinterName: config.bwPrinterName,
    colorPrinterName: config.colorPrinterName,
    configVersion: config.configVersion,
    agentHealthy,
    agentHealthyAt: updateState?.agentHealthyAt ?? null,
  });
}

function isValidPrinterName(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 120) return false;
  // Reject ASCII control characters.
  return !/[\u0000-\u001F\u007F]/.test(trimmed);
}

export async function PUT(request: NextRequest) {
  try {
    const unauthorized = await requireAdminResponse();
    if (unauthorized) return unauthorized;
    const { bwPrinterName, colorPrinterName } = await request.json();
    if (bwPrinterName === undefined && colorPrinterName === undefined) {
      return NextResponse.json({ error: "Provide bwPrinterName and/or colorPrinterName" }, { status: 400 });
    }
    if (bwPrinterName !== undefined && !isValidPrinterName(bwPrinterName)) {
      return NextResponse.json({ error: "Invalid bwPrinterName (1-120 characters, no control characters)" }, { status: 400 });
    }
    if (colorPrinterName !== undefined && !isValidPrinterName(colorPrinterName)) {
      return NextResponse.json({ error: "Invalid colorPrinterName (1-120 characters, no control characters)" }, { status: 400 });
    }
    await updateAgentConfig({
      bwPrinterName: bwPrinterName?.trim(),
      colorPrinterName: colorPrinterName?.trim()
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Update failed" }, { status: 400 });
  }
}
