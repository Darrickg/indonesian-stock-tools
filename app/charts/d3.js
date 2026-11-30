// d3 is loaded on demand (map and treemap only), pinned in config.js.
import { D3_URL } from "../config.js";

let pending = null;
export const loadD3 = () => (pending ||= import(D3_URL));
