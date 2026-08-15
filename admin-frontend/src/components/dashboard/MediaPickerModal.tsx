import { useCallback, useEffect, useState } from "react";
import { Dialog, useLanguage } from "@alphatrade/shared";
import type { MediaAssetItem } from "@alphatrade/shared";
import { listMediaAssets, uploadMediaFiles } from "@/api/media";
import CameraCaptureModal from "./CameraCaptureModal";
import { Camera, Check, Filter, Image as ImageIcon, Plus, Search, Sparkles, Upload } from "lucide-react";

type Props = {
  onClose: () => void;
  onSelect: (urls: string[]) => void;
  multiple?: boolean;
  selectedUrls?: string[];
};

export default function MediaPickerModal({ onClose, onSelect, multiple = true, selectedUrls = [] }: Props) {
  const { t, formatDate } = useLanguage();
  const [activeTab, setActiveTab] = useState<"library" | "upload">("library");

  const [items, setItems] = useState<MediaAssetItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [mimeType, setMimeType] = useState<string>("");
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);

  const [selected, setSelected] = useState<string[]>(selectedUrls);
  const [isUploading, setIsUploading] = useState(false);
  const [showCamera, setShowCamera] = useState(false);

  const loadAssets = useCallback(async (pageNum = 1) => {
    setLoading(true);
    try {
      const response = await listMediaAssets({
        page: pageNum,
        limit: 30,
        search: search.trim() || undefined,
        mimeType: mimeType || undefined,
      });
      setItems(response.items);
      setTotalCount(response.totalCount);
      setPage(response.page);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [search, mimeType]);

  useEffect(() => {
    void loadAssets(1);
  }, [loadAssets]);

  useEffect(() => {
    setSelected(selectedUrls);
  }, [selectedUrls]);

  function toggleSelect(url: string, alternateUrl?: string) {
    if (!multiple) {
      setSelected([url]);
      return;
    }
    setSelected(current => {
      if (current.includes(url)) return current.filter(u => u !== url);
      if (alternateUrl && current.includes(alternateUrl)) return current.filter(u => u !== alternateUrl).concat(url);
      return [...current, url];
    });
  }

  async function handleFileUpload(files: FileList | File[]) {
    const fileArray = Array.from(files);
    if (!fileArray.length) return;
    setIsUploading(true);
    try {
      const response = await uploadMediaFiles(fileArray);
      if (response.ok && response.items.length) {
        const uploadedUrls = response.items.map(item => item.enhancedUrl || item.publicUrl);
        if (multiple) {
          setSelected(curr => [...curr, ...uploadedUrls]);
        } else {
          setSelected([uploadedUrls[0]]);
        }
        await loadAssets(1);
        setActiveTab("library");
      }
    } catch (err) {
      // ignore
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
        className="mediaPickerModal"
        title={t("chooseFromMediaLibrary")}
        kicker={t("mediaGallery")}
        closeLabel={t("close")}
        onClose={onClose}
      >
        <div className="mediaPickerContainer">
          <div className="mediaPickerTabs">
            <button
              type="button"
              className={`mediaPickerTab ${activeTab === "library" ? "active" : ""}`}
              onClick={() => setActiveTab("library")}
            >
              <ImageIcon size={16} aria-hidden="true" /> {t("mediaLibraryTab")}
            </button>
            <button
              type="button"
              className={`mediaPickerTab ${activeTab === "upload" ? "active" : ""}`}
              onClick={() => setActiveTab("upload")}
            >
              <Upload size={16} aria-hidden="true" /> {t("uploadTab")}
            </button>
          </div>

          {activeTab === "upload" ? (
            <div className="mediaPickerUploadView">
              <div
                className="mediaPickerDropzone"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (e.dataTransfer.files) void handleFileUpload(e.dataTransfer.files);
                }}
              >
                <Upload size={40} className="mediaDropzoneIcon" aria-hidden="true" />
                <h4>{t("dropFilesToUpload")}</h4>
                <p>{t("uploadFirstMedia")}</p>

                <div className="mediaPickerUploadActions">
                  <label className="primaryButton">
                    <Plus size={16} aria-hidden="true" /> {t("uploadFiles")}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/avif"
                      multiple={multiple}
                      disabled={isUploading}
                      onChange={(e) => {
                        if (e.target.files) void handleFileUpload(e.target.files);
                      }}
                      style={{ display: "none" }}
                    />
                  </label>

                  <button
                    type="button"
                    className="secondaryAction"
                    onClick={() => setShowCamera(true)}
                  >
                    <Camera size={16} aria-hidden="true" /> {t("takePhoto")}
                  </button>
                </div>
                {isUploading && <div className="mediaUploadingBar">{t("uploading")}…</div>}
              </div>
            </div>
          ) : (
            <div className="mediaPickerLibraryView">
              <div className="mediaPickerToolbar">
                <div className="mediaSearchGroup">
                  <Search size={15} className="mediaSearchIcon" aria-hidden="true" />
                  <input
                    type="search"
                    placeholder={t("mediaSearchPlaceholder")}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>

                <div className="mediaFilterGroup">
                  <select
                    value={mimeType}
                    onChange={(e) => setMimeType(e.target.value)}
                    aria-label={t("allFormats")}
                  >
                    <option value="">{t("allFormats")}</option>
                    <option value="image/jpeg">JPEG</option>
                    <option value="image/png">PNG</option>
                    <option value="image/webp">WEBP</option>
                    <option value="image/avif">AVIF</option>
                  </select>

                  <button
                    type="button"
                    className="mediaToolbarCameraBtn"
                    onClick={() => setShowCamera(true)}
                    title={t("takePhoto")}
                  >
                    <Camera size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="mediaPickerGrid" role="listbox" aria-multiselectable={multiple}>
                {loading ? (
                  <div className="mediaPickerLoading">{t("loading")}…</div>
                ) : items.length === 0 ? (
                  <div className="mediaPickerEmpty">
                    <ImageIcon size={40} aria-hidden="true" />
                    <p>{t("noMediaFound")}</p>
                    <button
                      type="button"
                      className="primaryButton"
                      onClick={() => setActiveTab("upload")}
                    >
                      <Upload size={15} aria-hidden="true" /> {t("uploadMedia")}
                    </button>
                  </div>
                ) : (
                  items.map((item) => {
                    const activeUrl = item.enhancementStatus === "approved" && item.enhancedUrl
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
                      <div
                        key={item.id}
                        className={`mediaPickerCard ${isSelected ? "isSelected" : ""}`}
                        onClick={() => toggleSelect(activeUrl, item.publicUrl)}
                        role="option"
                        aria-selected={isSelected}
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            toggleSelect(activeUrl, item.publicUrl);
                          }
                        }}
                      >
                        <div className="mediaCardThumbWrapper">
                          <img src={activeUrl} alt={item.altText || item.title || item.filename} loading="lazy" />
                          {item.enhancedUrl && (
                            <span className="mediaCardAiBadge" title={t("enhancedBadge")}>
                              <Sparkles size={11} aria-hidden="true" />
                            </span>
                          )}
                          {isSelected && (
                            <span className="mediaCardCheckBadge">
                              {multiple ? selectedIndex : <Check size={12} />}
                            </span>
                          )}
                        </div>
                        <span className="mediaCardTitle" title={item.filename}>
                          {item.title || item.filename}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="mediaPickerFooter">
                <span className="mediaSelectedCount">
                  {selected.length > 0 ? t("selectedMediaCount", { count: selected.length }) : ""}
                </span>
                <div className="mediaPickerFooterActions">
                  <button type="button" className="secondaryAction" onClick={onClose}>
                    {t("cancel")}
                  </button>
                  <button
                    type="button"
                    className="primaryButton"
                    disabled={selected.length === 0}
                    onClick={handleInsert}
                  >
                    {t("insertSelectedMedia", { count: selected.length || 1 })}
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
