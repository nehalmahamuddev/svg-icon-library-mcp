export interface IconRecord {
  id: number;
  title: string;
  slug: string;
  author: string | null;
  license: string | null;
  collection_id: number | null;
  collection_slug: string | null;
  collection_name: string | null;
  tags: string[];
  view_box: string | null;
  width: string | null;
  height: string | null;
  element_count: number;
  colors: string[];
  color_count: number;
  is_multicolor: boolean;
  style: string;
  byte_size: number;
  file_path: string;
  source_url: string;
  original_url?: string | null;
  created_at?: string | null;
  svg?: string;
}

export interface CollectionRecord {
  collection_id: number;
  slug: string | null;
  name: string | null;
  icon_count: number;
  sample_icon_id?: number | null;
  sample_svg?: string;
}

export interface LibraryStats {
  total_icons: number;
  total_collections: number;
  enriched_collections?: number;
  total_svg_bytes?: number;
  styles?: Record<string, number>;
}

export type RightTab = "preview" | "react" | "react-native" | "png" | "data-uri";
export type PreviewBg = "grey" | "white" | "dark-grey" | "black" | "transparent" | "custom";
export type RasterFormat = "png" | "jpeg" | "webp" | "ico";

export interface PrettifyOptions {
  indent: "2" | "4" | "tab";
  shortTags: boolean;
}

export interface ReactOptions {
  typescript: boolean;
  singleQuotes: boolean;
  stripSemicolons: boolean;
  memo: boolean;
}

export interface OptimizeOptions {
  floatPrecision: number;
  plugins: Record<string, boolean>;
}
