import { Autocomplete, FormControl, MenuItem, Select, TextField } from "@mui/material";
import { FilterBar, FilterBarSeparator, Segmented } from "../../../components/datum/index.js";
import { RANGES } from "../marketplaceFormat.js";
import { Dot } from "./Dot.jsx";

const compact = { fontSize: "0.8125rem" };

// Datum filter bar: product, marketplace, optional Blinkit pincode, and the range presets.
export default function PageFilters({
  preset, onPreset, productOptions, variantId, onVariant, marketplaces, marketplace, onMarketplace, pincodes, pincode, onPincode,
}) {
  const product = productOptions.find((option) => option.variantId === variantId) ?? null;
  const blinkit = marketplace === "all" ? marketplaces.some((m) => m.code === "BLINKIT") : marketplace === "BLINKIT";
  return (
    <FilterBar ariaLabel="Marketplace filters">
      <Autocomplete
        size="small"
        autoHighlight
        disableClearable
        options={productOptions}
        value={product}
        onChange={(_event, option) => onVariant(option.variantId)}
        getOptionLabel={(option) => option.label}
        isOptionEqualToValue={(a, b) => a.variantId === b.variantId}
        noOptionsText="No matching product"
        ListboxProps={{ sx: compact }}
        sx={{ width: 340, maxWidth: "100%", "& .MuiInputBase-root": compact }}
        renderInput={(params) => (
          <TextField {...params} placeholder="Search product" inputProps={{ ...params.inputProps, "aria-label": "Product" }} />
        )}
      />
      <FormControl size="small" sx={{ minWidth: 190, maxWidth: "100%" }}>
        <Select
          value={marketplace}
          onChange={(event) => onMarketplace(event.target.value)}
          inputProps={{ "aria-label": "Marketplace" }}
          sx={compact}
        >
          <MenuItem value="all" sx={compact}>All marketplaces</MenuItem>
          {marketplaces.map((m) => (
            <MenuItem key={m.code} value={m.code} sx={compact}>
              <Dot code={m.code} />&nbsp;{m.name}
            </MenuItem>
          ))}
        </Select>
      </FormControl>
      {pincodes.length > 0 && blinkit ? (
        <FormControl size="small" sx={{ minWidth: 150 }}>
          <Select value={pincode} onChange={(event) => onPincode(event.target.value)} inputProps={{ "aria-label": "Blinkit pincode" }} sx={compact}>
            {pincodes.map((p) => <MenuItem key={p} value={p} sx={compact}>Blinkit {p}</MenuItem>)}
          </Select>
        </FormControl>
      ) : null}
      <FilterBarSeparator />
      <Segmented ariaLabel="Date range" options={RANGES} value={preset} onChange={onPreset} />
    </FilterBar>
  );
}
