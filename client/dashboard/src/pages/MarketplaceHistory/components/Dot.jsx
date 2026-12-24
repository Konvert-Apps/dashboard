import { colorOf } from "../marketplaceFormat.js";

export const Dot = ({ code, color }) => (
  <i className="mh-dot" style={{ "--mh-color": color || colorOf(code) }} aria-hidden="true" />
);

export default Dot;
