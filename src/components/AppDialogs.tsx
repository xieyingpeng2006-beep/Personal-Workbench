import { ComponentProps } from "react";
import { useAppDialogs } from "../hooks/useAppDialogs";
import { AppsController } from "../hooks/useApps";
import { Modal } from "./Modal";
import { SearchPalette, ShortcutPanel } from "./SearchPalette";
import { AppsManagerDialog } from "./AppsManagerDialog";

export function AppDialogs({ dialogs, applications, state, onSave, showToast }: {
  dialogs: ReturnType<typeof useAppDialogs>; applications: AppsController;
  state: ComponentProps<typeof Modal>["state"]; onSave: ComponentProps<typeof Modal>["onSave"];
  showToast: (message: string) => void;
}) {
  const { modal, closeModal, appsManage, setAppsManage, searchOpen, setSearchOpen, searchQuery, setSearchQuery, searchResults, searchInputRef, helpOpen, setHelpOpen } = dialogs;
  return <>
    <AppsManagerDialog open={appsManage} applications={applications} showToast={showToast} onClose={() => setAppsManage(false)} />
      {modal && (        <Modal type={modal.type} id={modal.id} parentId={modal.parentId} scheduleDraft={modal.scheduleDraft} todoDraft={modal.todoDraft} state={state}
          onSave={onSave}
          onClose={closeModal} />
      )}
      {searchOpen && (
        <SearchPalette query={searchQuery} setQuery={setSearchQuery} results={searchResults} onClose={() => setSearchOpen(false)} inputRef={searchInputRef} />
      )}
      {helpOpen && <ShortcutPanel onClose={() => setHelpOpen(false)} />}
  </>;
}
