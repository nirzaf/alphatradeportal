import { IconButton, useLanguage } from "@alphatrade/shared";
import type { ProductImageAsset } from "@alphatrade/shared";
import type { ProductCategory } from "@/api/catalog";
import { Camera, Image as ImageIcon, Upload, X } from "lucide-react";

export type ProductFormState = { sku: string; name: string; description: string; category: string; pack: string; price: string; stock: string; image_urls: string[] };
export type ProductFormErrors = Partial<Record<"sku" | "name" | "category" | "pack" | "price" | "stock" | "images", string>>;
export type ProductFormField = Exclude<keyof ProductFormState, "image_urls">;

type Props = {
  value: ProductFormState;
  categories: ProductCategory[];
  errors: ProductFormErrors;
  skuEditable: boolean;
  skuAvailable?: boolean | null;
  disabled?: boolean;
  imagesLoading?: boolean;
  imageUploading: boolean;
  pendingPreviews: string[];
  imageAssets?: ProductImageAsset[];
  onFieldChange: (field: ProductFormField, value: string) => void;
  onImageUpload: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onRemoveImage: (url: string) => void;
  onOpenMediaPicker?: () => void;
  onOpenCamera?: () => void;
};

export default function ProductFormFields({
  value,
  categories,
  errors,
  skuEditable,
  skuAvailable,
  disabled,
  imagesLoading,
  imageUploading,
  pendingPreviews,
  imageAssets = [],
  onFieldChange,
  onImageUpload,
  onRemoveImage,
  onOpenMediaPicker,
  onOpenCamera,
}: Props) {
  const { t } = useLanguage();
  const currentCategoryIsInactive = categories.some(category => category.name === value.category && !category.active);
  return <fieldset className="productFormFields" disabled={disabled}>
    <legend className="srOnly">{t("productDetails")}</legend>
    <label>{t("sku")} <input name="sku" value={value.sku} onChange={event => onFieldChange("sku", event.target.value)} aria-invalid={Boolean(errors.sku) || skuAvailable === false} required readOnly={!skuEditable} />{errors.sku && <small className="fieldError">{errors.sku}</small>}{skuEditable && skuAvailable === false && <small className="fieldError">{t("skuAlreadyExists")}</small>}{skuEditable && skuAvailable === true && <small className="fieldSuccess">{t("skuAvailable")}</small>}</label>
    <label>{t("productName")} <input name="product-name" value={value.name} onChange={event => onFieldChange("name", event.target.value)} aria-invalid={Boolean(errors.name)} required />{errors.name && <small className="fieldError">{errors.name}</small>}</label>
    <label>{t("productDescription")} <textarea name="product-description" value={value.description} onChange={event => onFieldChange("description", event.target.value)} rows={4} aria-describedby="product-description-hint" /><small id="product-description-hint" className="fieldHint">{t("productDescriptionHint")}</small></label>
    <div className="formTwo"><label>{t("category")}<select name="category" value={value.category} aria-invalid={Boolean(errors.category)} onChange={event => onFieldChange("category", event.target.value)} required><option value="" disabled>{t("selectCategory")}</option>{categories.filter(category => category.active).map(category => <option key={category.id} value={category.name}>{category.name}</option>)}{currentCategoryIsInactive && <option value={value.category} disabled>{value.category} ({t("disabled")})</option>}</select>{errors.category && <small className="fieldError">{errors.category}</small>}</label><label>{t("packSize")} <span className="fieldOptional">({t("optional")})</span><input name="pack" value={value.pack} onChange={event => onFieldChange("pack", event.target.value)} aria-invalid={Boolean(errors.pack)} />{errors.pack && <small className="fieldError">{errors.pack}</small>}</label></div>
    <div className="formTwo"><label>{t("price")} <input name="price" type="number" min="0.01" step="0.01" inputMode="decimal" value={value.price} onChange={event => onFieldChange("price", event.target.value)} aria-invalid={Boolean(errors.price)} required />{errors.price && <small className="fieldError">{errors.price}</small>}</label><label>{t("stock")} <input name="stock" type="number" min="0" step="1" inputMode="numeric" value={value.stock} onChange={event => onFieldChange("stock", event.target.value)} aria-invalid={Boolean(errors.stock)} required />{errors.stock && <small className="fieldError">{errors.stock}</small>}</label></div>
    <div className="uploadField">
      <span className="formLabel">{t("productImages")}</span>
      <small className="fieldHint">{t("productImagesHint")}</small>
      <small className="imageCount" aria-live="polite">{imagesLoading ? t("loadingProductImages") : t("attachedImageCount", { count: value.image_urls.length })}</small>
      {errors.images && <small className="fieldError" role="alert">{errors.images}</small>}
      <div className="uploadRow">
        <label className="uploadButton">
          <Upload size={14} aria-hidden="true" />
          {imageUploading ? t("uploading") : t("uploadImages")}
          <input type="file" name={skuEditable ? "product-images" : "edit-product-images"} accept="image/jpeg,image/png,image/webp,image/avif" multiple onChange={onImageUpload} disabled={imageUploading} />
        </label>

        {onOpenMediaPicker && (
          <button
            type="button"
            className="secondaryAction productFormMediaPickerBtn"
            onClick={onOpenMediaPicker}
            disabled={imageUploading}
          >
            <ImageIcon size={14} aria-hidden="true" /> {t("pickFromMedia")}
          </button>
        )}

        {onOpenCamera && (
          <button
            type="button"
            className="secondaryAction productFormCameraBtn"
            onClick={onOpenCamera}
            disabled={imageUploading}
          >
            <Camera size={14} aria-hidden="true" /> {t("takePhoto")}
          </button>
        )}

        <div className="imagePreviewList" aria-label={t("productImages")} aria-busy={imagesLoading}>
          {pendingPreviews.map(url => <div className="imagePreview uploading" key={url}><img src={url} alt={t("uploading")} width={64} height={64} loading="lazy" /><span>{t("uploading")}</span></div>)}
          {value.image_urls.map((url, index) => {
            const asset = imageAssets.find(item => item.originalUrl === url);
            const previewUrl = asset?.status === "approved" && asset.optimizedUrl ? asset.optimizedUrl : url;
            return <div className="imagePreview" key={url}>
              <img src={previewUrl} alt={t("productImageNumber", { number: index + 1 })} width={64} height={64} loading="lazy" />
              {index === 0 && <span>{t("primaryImage")}</span>}
              {asset?.status === "approved" && <small className="imagePreviewStatus">{t("enhancementApproved")}</small>}
              <IconButton variant="danger" label={t("removeProductImageAction", { number: index + 1 })} tooltip={t("removeProductImageAction", { number: index + 1 })} icon={<X size={14} />} disabled={imageUploading} onClick={() => onRemoveImage(url)} />
            </div>;
          })}
        </div>
      </div>
    </div>
  </fieldset>;
}
