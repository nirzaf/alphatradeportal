import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Dialog, Pagination, useLanguage } from "@alphatrade/shared";
import { useAdminMedia } from "@/hooks/useAdminData";
import { uploadMediaFiles } from "@/api/media";
import CameraCaptureModal from "./CameraCaptureModal";
import EnhancementProgressIndicator, {
  isEnhancementInProgress,
} from "./EnhancementProgressIndicator";
import { Camera, Check, Image as ImageIcon, Plus, Search, Sparkles, Upload } from "lucide-react";

type Props = {
  onClose: () => void;
  onSelect: (urls: string[]) => void;
  multiple?: boolean;
  confirmLabel?: string;
  selectedUrls?: string[];
};

const EMPTY_SELECTED_URLS: string[] = [];

export default function MediaPickerModal({
  onClose,
  onSelect,
  multiple = true,
  confirmLabel,
  selectedUrls = EMPTY_SELECTED_URLS,
}: Props) {
  const { t } = useLanguage();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<"library" | "upload">("library");

  const [search, setSearch] = useState("");
  const [mimeType, setMimeType] = useState<string>("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>(selectedUrls);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [showCamera, setShowCamera] = useState(false);
  const uploadInputRef = useRef<HTMLInputElement>(null);

  const mediaQuery = useAdminMedia(
    { page, limit: 30, search, mimeType, sort: "newest" },
    activeTab === "library",
  );
  const items = mediaQuery.data?.items ?? [];
  const loading = mediaQuery.isPending || mediaQuery.isFetching;

  useEffect(() => {
    setSelected(selectedUrls);
  }, [selectedUrls]);

  function toggleSelect(url: string, alternateUrl?: string) {
    if (!multiple) {
      setSelected([url]);
      return;
    }
    setSelected((current) => {
      if (current.includes(url)) return current.filter((u) => u !== url);
      if (alternateUrl && current.includes(alternateUrl))
        return current.filter((u) => u !== alternateUrl).concat(url);
      return [...current, url];
    });
  }

  async function handleFileUpload(files: FileList | File[]) {
    if (isUploading) return;
    const fileArray = Array.from(files);
    if (!fileArray.length) return;
    setIsUploading(true);
    setUploadError("");
    try {
      const response = await uploadMediaFiles(fileArray);
      const uploadedUrls = response.items
        .map((item) => item.enhancedUrl || item.publicUrl)
        .filter((url): url is string => Boolean(url));
      if (!response.ok) {
        setUploadError(t("mediaUploadFailed"));
      } else if (!uploadedUrls.length) {
        setUploadError(t("mediaUploadNoAssets"));
      } else {
        if (multiple) {
          setSelected((curr) => [...curr, ...uploadedUrls]);
        } else {
          setSelected([uploadedUrls[0]]);
        }
        await queryClient.invalidateQueries({ queryKey: ["admin", "media-list"] });
        setPage(1);
        setActiveTab("library");
      }
    } catch {
      setUploadError(t("mediaUploadFailed"));
    } finally {
      setIsUploading(false);
    }
  }

  function handleInsert() {
    if (selected.length) {
      onSelect(selected);
      onClose();
    }
  }

  return (
    <>
      <Dialog
        title={t("chooseFromMediaLibrary")}
        kicker={t("mediaGallery")}
        closeLabel={t("close")}
        onClose={onClose}
      >
        <div className="space-y-4">
          <div className="flex border-b border-slate-200">
            <button
              type="button"
              className={`flex items-center gap-2 px-4 min-h-11 text-xs font-bold border-b-2 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${activeTab === "library" ? "border-brand text-brand" : "border-transparent text-slate-500 hover:text-slate-700"}`}
              onClick={() => setActiveTab("library")}
            >
              <ImageIcon size={16} aria-hidden="true" /> {t("mediaLibraryTab")}
            </button>
            <button
              type="button"
              className={`flex items-center gap-2 px-4 min-h-11 text-xs font-bold border-b-2 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${activeTab === "upload" ? "border-brand text-brand" : "border-transparent text-slate-500 hover:text-slate-700"}`}
              onClick={() => setActiveTab("upload")}
            >
              <Upload size={16} aria-hidden="true" /> {t("uploadTab")}
            </button>
          </div>

          {activeTab === "upload" ? (
            <div>
              {uploadError && (
                <p
                  className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-800"
                  role="alert"
                >
                  {uploadError}
                </p>
              )}
              <div
                className="p-8 border-2 border-dashed border-slate-300 hover:border-brand rounded-2xl text-center flex flex-col items-center justify-center space-y-3 bg-slate-50/50 transition-colors"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (e.dataTransfer.files) void handleFileUpload(e.dataTransfer.files);
                }}
              >
                <Upload size={40} className="text-slate-400" aria-hidden="true" />
                <h4 className="font-display font-bold text-sm text-ink">
                  {t("dropFilesToUpload")}
                </h4>
                <p className="text-xs text-slate-500 max-w-xs">{t("uploadFirstMedia")}</p>

                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                  <button
                    type="button"
                    disabled={isUploading}
                    onClick={() => uploadInputRef.current?.click()}
                    className="inline-flex items-center gap-2 min-h-11 px-4 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:opacity-50"
                  >
                    <Plus size={16} aria-hidden="true" /> {t("uploadFiles")}
                  </button>
                  <input
                    ref={uploadInputRef}
                    type="file"
                    aria-label={t("uploadFiles")}
                    accept="image/jpeg,image/png,image/webp,image/avif"
                    multiple={multiple}
                    disabled={isUploading}
                    onChange={(e) => {
                      if (e.target.files) void handleFileUpload(e.target.files);
                    }}
                    className="hidden"
                  />

                  <button
                    type="button"
                    className="inline-flex items-center gap-2 min-h-11 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    onClick={() => setShowCamera(true)}
                  >
                    <Camera size={16} aria-hidden="true" /> {t("takePhoto")}
                  </button>
                </div>
                {isUploading && (
                  <div className="text-xs font-bold text-brand animate-pulse pt-2">
                    {t("uploading")}…
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative flex-1 min-w-[200px] flex items-center h-11 px-3 rounded-xl border border-slate-200 bg-slate-50/50 focus-within:bg-white focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20 transition-colors">
                  <Search size={15} className="text-slate-400 shrink-0" aria-hidden="true" />
                  <input
                    type="search"
                    name="media-search"
                    aria-label={t("mediaSearchPlaceholder")}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={t("mediaSearchPlaceholder")}
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setPage(1);
                    }}
                    className="w-full bg-transparent border-0 outline-none text-xs text-ink px-2 focus-visible:outline-none"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <select
                    name="media-mime-type"
                    autoComplete="off"
                    value={mimeType}
                    onChange={(e) => {
                      setMimeType(e.target.value);
                      setPage(1);
                    }}
                    aria-label={t("allFormats")}
                    className="h-11 px-3 rounded-xl border border-slate-200 bg-slate-50/50 text-xs font-semibold text-slate-700 focus-visible:bg-white focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  >
                    <option value="">{t("allFormats")}</option>
                    <option value="image/jpeg">JPEG</option>
                    <option value="image/png">PNG</option>
                    <option value="image/webp">WEBP</option>
                    <option value="image/avif">AVIF</option>
                  </select>

                  <button
                    type="button"
                    className="size-11 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 grid place-items-center cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    onClick={() => setShowCamera(true)}
                    title={t("takePhoto")}
                    aria-label={t("takePhoto")}
                  >
                    <Camera size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>

              {mediaQuery.error && !loading ? (
                <div
                  className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm font-semibold text-red-800"
                  role="alert"
                  aria-live="assertive"
                >
                  <p>{t("mediaLoadFailed")}</p>
                  <button
                    type="button"
                    className="mt-3 min-h-11 rounded-xl border border-red-300 bg-white px-4 text-xs font-bold text-red-800 hover:bg-red-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
                    onClick={() => void mediaQuery.refetch()}
                  >
                    {t("retry")}
                  </button>
                </div>
              ) : null}
              <div
                className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-3 max-h-[340px] overflow-y-auto pr-1"
                role="group"
                aria-label={t("selectMedia")}
              >
                {loading ? (
                  <div className="col-span-full py-12 text-center text-xs text-slate-500 animate-pulse">
                    {t("loading")}…
                  </div>
                ) : mediaQuery.error ? null : items.length === 0 ? (
                  <div className="col-span-full py-12 text-center space-y-3">
                    <ImageIcon size={40} className="mx-auto text-slate-300" aria-hidden="true" />
                    <p className="text-xs text-slate-500">{t("noMediaFound")}</p>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1.5 min-h-11 px-4 rounded-xl bg-brand text-white font-bold text-xs cursor-pointer hover:bg-brand-dark transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                      onClick={() => setActiveTab("upload")}
                    >
                      <Upload size={15} aria-hidden="true" /> {t("uploadMedia")}
                    </button>
                  </div>
                ) : (
                  items.map((item) => {
                    const activeUrl =
                      item.enhancementStatus === "approved" && item.enhancedUrl
                        ? item.enhancedUrl
                        : item.publicUrl;
                    const selectedUrl = selected.includes(activeUrl)
                      ? activeUrl
                      : selected.includes(item.publicUrl)
                        ? item.publicUrl
                        : null;
                    const isSelected = selectedUrl !== null;
                    const selectedIndex = selectedUrl ? selected.indexOf(selectedUrl) + 1 : 0;
                    return (
                      <button
                        type="button"
                        key={item.id}
                        className={`relative rounded-xl border overflow-hidden cursor-pointer text-left transition-[border-color,box-shadow,background-color] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${isSelected ? "border-brand ring-2 ring-brand/30" : "border-slate-200 hover:border-slate-300"}`}
                        onClick={() => toggleSelect(activeUrl, item.publicUrl)}
                        aria-pressed={isSelected}
                        aria-label={`${t("selectMediaAsset")}: ${item.title || item.filename}`}
                      >
                        <div className="aspect-square bg-slate-100 relative overflow-hidden flex items-center justify-center">
                          <img
                            src={activeUrl}
                            alt={item.altText || item.title || item.filename}
                            className="size-full object-cover"
                            width={640}
                            height={640}
                            loading="lazy"
                          />
                          {isEnhancementInProgress(item.enhancementStatus) && (
                            <EnhancementProgressIndicator status={item.enhancementStatus} />
                          )}
                          {item.enhancedUrl && (
                            <span
                              className="absolute top-1 left-1 size-5 rounded-md bg-purple-600/90 text-white grid place-items-center"
                              aria-hidden="true"
                            >
                              <Sparkles size={11} aria-hidden="true" />
                            </span>
                          )}
                          {isSelected && (
                            <span className="absolute top-1 right-1 size-5 rounded-md bg-brand text-white font-bold text-[10px] grid place-items-center shadow-xs">
                              {multiple ? selectedIndex : <Check size={12} aria-hidden="true" />}
                            </span>
                          )}
                        </div>
                        <span
                          className="block p-1.5 text-[11px] font-medium text-ink truncate bg-white border-t border-slate-100"
                          title={item.filename}
                        >
                          {item.title || item.filename}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>

              {!loading &&
                !mediaQuery.error &&
                mediaQuery.data &&
                mediaQuery.data.totalCount > 0 && (
                  <Pagination
                    page={page}
                    pageSize={mediaQuery.data.limit || 30}
                    totalCount={mediaQuery.data.totalCount}
                    disabled={mediaQuery.isFetching}
                    onPageChange={setPage}
                  />
                )}

              <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-100">
                <span className="text-xs font-bold text-slate-600">
                  {selected.length > 0 ? t("selectedMediaCount", { count: selected.length }) : ""}
                </span>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    className="min-h-11 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    onClick={onClose}
                  >
                    {t("cancel")}
                  </button>
                  <button
                    type="button"
                    className="min-h-11 px-4 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer disabled:opacity-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                    disabled={selected.length === 0}
                    onClick={handleInsert}
                  >
                    {confirmLabel ?? t("insertSelectedMedia", { count: selected.length || 1 })}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </Dialog>

      {showCamera && (
        <CameraCaptureModal
          onClose={() => setShowCamera(false)}
          onCapture={(file) => void handleFileUpload([file])}
        />
      )}
    </>
  );
}
