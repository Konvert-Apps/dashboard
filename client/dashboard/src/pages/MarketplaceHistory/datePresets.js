import dayjs from "dayjs";

// The same quick ranges as the dashboard's main date picker (UnifiedFilterBar).
const day = (offset = 0) => dayjs().subtract(offset, "day").startOf("day");

export const DATE_PRESETS = [
  { label: "Today", getValue: () => [day(), day()] },
  { label: "Yesterday", getValue: () => [day(1), day(1)] },
  { label: "Last 7 days", getValue: () => [day(7), day(1)] },
  { label: "Last 30 days", getValue: () => [day(30), day(1)] },
  { label: "Last month", getValue: () => [dayjs().subtract(1, "month").startOf("month"), dayjs().subtract(1, "month").endOf("month").startOf("day")] },
  { label: "Month-to-date", getValue: () => [dayjs().startOf("month"), day()] },
  { label: "Last 90 days", getValue: () => [day(90), day(1)] },
];
