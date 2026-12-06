# Pricing System

All monetary values are stored and computed in **paise** (₹1 = 100 paise). The UI converts to rupees at display time via `formatRupees()`.

---

## Configuration Fields (`pricing_config`)

### Per-Page Rates
| Field | Description |
| :--- | :--- |
| `bwPerPagePaise` | Cost per B&W page (simplex) |
| `colorPerPagePaise` | Cost per Color page |
| `duplexBwPerPagePaise` | Cost per B&W page when printed duplex (paired pages; odd trailing page uses `bwPerPagePaise`) |
| `photoPrintPaise` | Flat cost per photo print |

### Flat Paper Size Extra Prices
Multipliers are **not** used. Each paper size stores a flat extra paise charge per page in `paperSizePrices` (JSONB):
- Default: `{"A4": 0, "A3": 200}` (A4 = standard base rate; A3 = +₹2.00/page)
- Admins can add custom paper sizes (e.g., `Legal`, `A5`) from the Pricing panel.

### Add-ons (Flat Per Document / Page)
| Field | Description |
| :--- | :--- |
| `spiralBindingSlab1Paise` | Flat fee per document for Spiral Binding (default `2000` = ₹20.00) |
| `coverFilePaise` | Flat fee for Cover File |
| `bondPaperPerPagePaise` | Extra per-page fee for Bond Paper |

### Feature Toggles
A4 paper and B&W printing are always enabled. Optional features are controlled by boolean flags:
- `enableColor` (default `true`)
- `enableA3` (default `true`)
- `enableSpiralBinding` (default `true`)
- `enableCoverFile` (default `false`)
- `enableBondPaper` (default `false`)

### Queue Expiry
- `enableQueueExpiry` (boolean, default `true`)
- `expiryMinutes` (integer, default `1440` = 24 hours)

---

## Price Formula

### Photo Jobs
```
price = photoPrintPaise × copies
```

### Document Jobs
1. **Selected pages:** `selectedPages = selectedPageCount(pageCount, pageRange)`
2. **Base page cost:** `(B&W/Color/Duplex rate × selectedPages) + (paperSizePrices[paperSize] × selectedPages)`
3. **Multiply by copies:** `printTotal = perCopyTotal × copies`
4. **Add-ons:** `(hasSpiralBinding ? spiralBindingSlab1Paise × spiralBindingQty : 0) + (hasCoverFile ? coverFilePaise × coverFileQty : 0) + (hasBondPaper ? bondPaperPerPagePaise × selectedPages × copies : 0)`
5. **Final Total:** `printTotal + addonTotal` (pickup-only, no delivery fee).
