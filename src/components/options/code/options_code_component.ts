import { markup, onWillDestroy, useState, xml } from "@odoo/owl";
import { EnhancedComponent } from "../../../js/enhancedComponent";
import { HeadingComponent } from "../../heading/heading_component";
import { CodeService, DirEntry, GitBranch, GitCommit } from "../../../services/codeService";
import { BundleCodeService } from "../../../services/bundleCodeService";
import { RepoFs, getEditableRepoFs, getRepoFs } from "../../../services/repoFsFactory";
import { isBaselineStale } from "../../../services/repoEditService";
import type { ExtractProgress } from "../../../services/repoExtractorService";
import { ManifestProject as ManifestProjectModel } from "../../../models/manifestProject";
import {
    detectFileLang, imageMime, supportsHighlight, highlightLines, FileLang,
} from "./syntax_highlight";
import { renderMarkdown } from "./markdown";
import { replaceLine, singleLine } from "./lineEdit";
import { shortRevision } from "./revision";
import { Server } from "../../../models/server";
import { Workspace } from "../../../models/workspace";
import { Note } from "../../../models/note";
import { filterRepos } from "./repoFilter";
import { allVersions, allOrgs, groupByVersion, type RepoGroup } from "./repoGrouping";

/** Extracts the Odoo version from a manifest path prefix, e.g. "odoo18.0/addons/…" → "18.0". */
function odooVersionOf(path: string): string {
    const m = path.match(/^odoo(\d+\.\d+)\//);
    return m ? m[1] : "";
}

/** The text an error carries, whatever was thrown. */
function errorText(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
}

type Mode = "bundle" | "ssh-path" | "ssh-url";
const MODES: readonly Mode[] = ["bundle", "ssh-path", "ssh-url"];
/** localStorage key of the last mode chosen, restored on the next opening. */
const MODE_PREF_KEY = "options.code.mode";
type Phase = "setup" | "browser";
type BrowserTab = "files" | "git";
type FileViewMode = "code" | "markdown" | "image";
type BundleTarget = "mobile" | "erplibre" | "test";

/**
 * HTML that `t-out` inserts as markup instead of escaping it. Only
 * highlightLines and renderMarkdown produce it, and both escape the file's
 * text before adding their own tags, so file content never becomes markup.
 */
type Html = ReturnType<typeof markup>;

type ManifestProject = ManifestProjectModel;

/**
 * The confirmations of an action that deletes the editable copy, chosen by
 * what the copy holds: uncommitted edits only, one or several commits after
 * the baseline, or both.
 */
interface LossQuestionKeys {
    dirty: string;
    one: string;
    other: string;
    dirtyOne: string;
    dirtyOther: string;
}

const EXIT_EDITING_KEYS: LossQuestionKeys = {
    dirty: "dialog.exit_editing_confirm",
    one: "dialog.exit_editing_commits_one",
    other: "dialog.exit_editing_commits_other",
    dirtyOne: "dialog.exit_editing_commits_dirty_one",
    dirtyOther: "dialog.exit_editing_commits_dirty_other",
};

const BASELINE_RESET_KEYS: LossQuestionKeys = {
    dirty: "dialog.baseline_reset_confirm",
    one: "dialog.baseline_reset_commits_one",
    other: "dialog.baseline_reset_commits_other",
    dirtyOne: "dialog.baseline_reset_commits_dirty_one",
    dirtyOther: "dialog.baseline_reset_commits_dirty_other",
};

// ── Component ─────────────────────────────────────────────────────────────────

const BREADCRUMBS = [{ label: "Options", url: "/options" }];

export class OptionsCodeComponent extends EnhancedComponent {
    static template = xml`
<div id="options-code-component">
  <HeadingComponent title="t('heading.code')" breadcrumbs="breadcrumbs" />

  <!-- Extraction of a manifest repo into the Cache, on connect or re-extract -->
  <t t-if="state.extractProgress.total > 0">
    <div class="code__extract-progress">
      <progress t-att-max="state.extractProgress.total" t-att-value="state.extractProgress.written"/>
      <span class="code__extract-progress-label"
            t-esc="t('label.extract_progress', { written: state.extractProgress.written, total: state.extractProgress.total })"/>
    </div>
  </t>

  <!-- ══════════════════ SETUP ══════════════════ -->
  <t t-if="state.phase === 'setup'">
    <div class="code-setup">

      <!-- Mode selector -->
      <div class="code-setup__label"><t t-esc="t('label.mode')"/></div>
      <div class="code-setup__mode-row">
        <button class="code-setup__mode-btn"
                t-att-class="{ 'code-setup__mode-btn--active': state.mode === 'bundle' }"
                t-on-click="() => this.onModeChange('bundle')">
          <t t-esc="t('button.code_mode_bundle')"/>
        </button>
        <button class="code-setup__mode-btn"
                t-att-class="{ 'code-setup__mode-btn--active': state.mode === 'ssh-path' }"
                t-on-click="() => this.onModeChange('ssh-path')">
          <t t-esc="t('button.code_mode_ssh_path')"/>
        </button>
        <button class="code-setup__mode-btn"
                t-att-class="{ 'code-setup__mode-btn--active': state.mode === 'ssh-url' }"
                t-on-click="() => this.onModeChange('ssh-url')">
          <t t-esc="t('button.code_mode_git_url')"/>
        </button>
      </div>

      <t t-if="state.mode === 'bundle'">
        <div class="code-setup__hint"><t t-esc="t('hint.bundle_mode')"/></div>
        <div class="code-setup__label"><t t-esc="t('label.bundle_target')"/></div>
        <div class="code-setup__modes">
          <button class="code-setup__mode-btn"
                  t-att-class="{ 'code-setup__mode-btn--active': state.bundleTarget === 'mobile' }"
                  t-on-click="() => state.bundleTarget = 'mobile'">
            📱 <t t-esc="t('label.bundle_mobile')"/>
          </button>
          <button class="code-setup__mode-btn"
                  t-att-class="{ 'code-setup__mode-btn--active': state.bundleTarget === 'erplibre' }"
                  t-on-click="() => state.bundleTarget = 'erplibre'">
            🏠 <t t-esc="t('label.bundle_erplibre')"/>
          </button>
          <button class="code-setup__mode-btn"
                  t-att-class="{ 'code-setup__mode-btn--active': state.bundleTarget === 'test' }"
                  t-on-click="() => state.bundleTarget = 'test'">
            🧪 <t t-esc="t('label.bundle_test')"/>
          </button>
        </div>
        <div class="code-setup__hint" t-if="state.bundleTarget === 'test'"
             t-esc="t('hint.bundle_test')"/>
      </t>
      <t t-if="state.mode === 'ssh-path'">
        <div class="code-setup__hint"><t t-esc="t('hint.ssh_path_mode')"/></div>
      </t>
      <t t-if="state.mode === 'ssh-url'">
        <div class="code-setup__hint"><t t-esc="t('hint.ssh_url_mode')"/></div>
      </t>

      <!-- ── SSH PATH ── -->
      <t t-if="state.mode === 'ssh-path'">
        <div class="code-setup__label"><t t-esc="t('label.ssh_server')"/></div>
        <select class="code-setup__select"
                t-model="state.selectedServerId"
                t-on-change="onServerChange">
          <option value="" t-esc="t('label.pick_server')"/>
          <t t-foreach="state.servers" t-as="srv" t-key="srv.host + '|' + srv.username">
            <option t-att-value="srv.host + '|' + srv.username"
                    t-esc="(srv.label || srv.host) + ' (' + srv.username + '@' + srv.host + ')'" />
          </t>
        </select>

        <t t-if="state.selectedServerId">
          <div class="code-setup__label"><t t-esc="t('label.workspace')"/></div>
          <t t-if="state.workspacesLoading">
            <div class="code__spinner"><t t-esc="t('message.loading_workspaces')"/></div>
          </t>
          <t t-elif="state.serverWorkspaces.length > 0">
            <ul class="code-setup__workspace-list">
              <t t-foreach="state.serverWorkspaces" t-as="ws" t-key="ws.path">
                <li class="code-setup__workspace-item"
                    t-att-class="{ 'code-setup__workspace-item--active': state.repoPath === ws.path }"
                    t-on-click="() => state.repoPath = ws.path">
                  <span class="code-setup__workspace-icon">🗂</span>
                  <span class="code-setup__workspace-path" t-esc="ws.path" />
                </li>
              </t>
            </ul>
          </t>
          <t t-else="">
            <div class="code__empty"><t t-esc="t('message.no_workspace')"/></div>
          </t>

          <div class="code-setup__label"><t t-esc="t('label.custom_path')"/></div>
          <input class="code-setup__input" type="text"
                 t-model="state.repoPath"
                 t-att-placeholder="t('placeholder.custom_path')"
                 autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" />
        </t>
      </t>

      <!-- ── SSH URL (offline manifest repos) ── -->
      <t t-if="state.mode === 'ssh-url'">
        <t t-if="state.manifestProjects.length > 0">
          <div class="code-setup__label"><t t-esc="t('label.available_repos')"/></div>

          <!-- Text filter + count -->
          <input class="code-setup__input code-setup__filter-input"
                 type="search"
                 t-model="state.repoFilter"
                 t-att-placeholder="t('placeholder.filter_repos')"
                 autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" />
          <div class="code-setup__repo-count">
            <t t-esc="this.filteredProjectsAll.length"/> / <t t-esc="state.manifestProjects.length"/>
          </div>

          <!-- Version filter chips -->
          <t t-if="this.availableVersions.length > 1">
            <div class="code-setup__filter-row">
              <span class="code-setup__filter-row-label"><t t-esc="t('label.filter_version')"/></span>
              <button class="code-setup__filter-chip"
                      t-att-class="{ 'code-setup__filter-chip--active': !state.versionFilter }"
                      t-on-click="() => this.onVersionFilter('')">
                <t t-esc="t('label.version_all')"/>
              </button>
              <t t-foreach="this.availableVersions" t-as="ver" t-key="ver">
                <button class="code-setup__filter-chip"
                        t-att-class="{ 'code-setup__filter-chip--active': state.versionFilter === ver }"
                        t-on-click="() => this.onVersionFilter(ver)">
                  <t t-esc="ver"/>
                </button>
              </t>
            </div>
          </t>

          <!-- Org filter chips (shown when >1 org) -->
          <t t-if="this.availableOrgs.length > 1">
            <div class="code-setup__filter-row">
              <span class="code-setup__filter-row-label"><t t-esc="t('label.filter_org')"/></span>
              <button class="code-setup__filter-chip"
                      t-att-class="{ 'code-setup__filter-chip--active': !state.orgFilter }"
                      t-on-click="() => this.onOrgFilter('')">
                <t t-esc="t('label.org_all')"/>
              </button>
              <t t-foreach="this.availableOrgs" t-as="org" t-key="org">
                <button class="code-setup__filter-chip"
                        t-att-class="{ 'code-setup__filter-chip--active': state.orgFilter === org }"
                        t-on-click="() => this.onOrgFilter(org)">
                  <t t-esc="org"/>
                </button>
              </t>
            </div>
          </t>

          <!-- Grouped collapsible chip list -->
          <div class="code-setup__chips-scroll">
            <t t-if="this.groupedRepos.length === 0">
              <div class="code-setup__chips-empty"><t t-esc="t('message.no_repo_match')"/></div>
            </t>
            <t t-foreach="this.groupedRepos" t-as="grp" t-key="grp.key">
              <div class="code-setup__group">
                <button class="code-setup__group-header"
                        t-att-class="{ 'code-setup__group-header--open': this.isGroupExpanded(grp.key) }"
                        t-att-aria-label="t('aria.toggle_group')"
                        t-on-click="() => this.onToggleGroup(grp.key)">
                  <span class="code-setup__group-title">
                    <t t-if="grp.key"><t t-esc="grp.key"/></t>
                    <t t-else=""><t t-esc="t('label.group_other')"/></t>
                  </span>
                  <span class="code-setup__group-count"><t t-esc="grp.projects.length"/></span>
                  <span class="code-setup__group-caret"><t t-if="this.isGroupExpanded(grp.key)">▾</t><t t-else="">▸</t></span>
                </button>
                <t t-if="this.isGroupExpanded(grp.key)">
                  <div class="code-setup__chips">
                    <t t-foreach="grp.projects" t-as="proj" t-key="proj.slug">
                      <button class="code-setup__chip"
                              t-att-class="{ 'code-setup__chip--active': state.selectedSlug === proj.slug }"
                              t-on-click="() => this.onChipClick(proj)">
                        <span class="code-setup__chip-name" t-esc="proj.name" />
                        <t t-if="this.versionOf(proj)">
                          <span class="code-setup__chip-version" t-esc="this.versionOf(proj)"/>
                        </t>
                        <span class="code-setup__chip-rev" t-att-title="proj.revision"
                              t-esc="'@' + this.shortRevision(proj.revision)" />
                      </button>
                    </t>
                  </div>
                </t>
              </div>
            </t>
          </div>
        </t>
        <t t-else="">
          <div class="code__empty"><t t-esc="t('message.no_bundled_repo')"/></div>
        </t>

        <!-- Editable repos the shipped manifest no longer lists: their Data copy -->
        <t t-if="state.orphanSlugs.length > 0">
          <div class="code-setup__label"><t t-esc="t('label.orphan_repos')"/></div>
          <div class="code-setup__hint"><t t-esc="t('hint.orphan_repos')"/></div>
          <div class="code-setup__chips code-setup__chips--orphan">
            <t t-foreach="state.orphanSlugs" t-as="slug" t-key="slug">
              <button class="code-setup__chip"
                      t-att-class="{ 'code-setup__chip--active': state.selectedSlug === slug }"
                      t-on-click="() => this.onOrphanClick(slug)">
                <span class="code-setup__chip-name" t-esc="slug" />
              </button>
            </t>
          </div>
        </t>

        <div class="code-setup__label"><t t-esc="t('label.git_url')"/></div>
        <input class="code-setup__input" type="text"
               t-model="state.repoPath"
               t-on-input="onRepoUrlInput"
               placeholder="https://github.com/user/repo.git"
               autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" />
      </t>

      <!-- Sticky footer: selected repo indicator + error + connect button -->
      <div class="code-setup__sticky-footer">
        <t t-if="state.mode === 'ssh-url' and (state.repoPath or this.selectedOrphan)">
          <div class="code-setup__selected-repo">
            <span class="code-setup__selected-label"><t t-esc="t('label.selected_repo')"/></span>
            <span class="code-setup__selected-name" t-esc="this.selectedProjectName or state.repoPath"/>
            <t t-if="this.selectedProjectVersion">
              <span class="code-setup__chip-version" t-esc="this.selectedProjectVersion"/>
            </t>
          </div>
        </t>
        <t t-if="state.error">
          <div class="code__error" t-esc="state.error" />
        </t>
        <button class="code__btn code__btn--primary"
                t-att-disabled="state.loading or this.connectDisabled"
                t-on-click="() => this.onConnect()">
          <t t-if="state.loading"><t t-esc="t('message.connecting_short')"/></t>
          <t t-else=""><t t-esc="t('button.connect')"/></t>
        </button>
      </div>

    </div>
  </t>

  <!-- ══════════════════ BROWSER ══════════════════ -->
  <t t-if="state.phase === 'browser'">

    <!-- Two rows: what is open, then the actions, which wrap on a narrow screen -->
    <div class="code-browser__header">
      <div class="code-browser__server-info">
        <span class="code-browser__server-label" t-esc="state.serverLabel" t-att-title="state.serverLabel" />
        <span class="code-browser__branch" t-esc="this.branchLabel" t-att-title="this.branchLabel" />
      </div>
      <div class="code-browser__actions">
        <t t-if="state.mode === 'ssh-url' and !state.isEditable">
          <button class="code__btn code__btn--edit"
                  t-on-click="() => this.onPromoteEdit()"
                  t-att-disabled="state.promoting or state.reextracting">
            <t t-if="state.promoting"><t t-esc="t('button.promoting')"/></t>
            <t t-else=""><t t-esc="t('button.enable_editing')"/></t>
          </button>
          <button class="code__btn code__btn--reextract"
                  t-on-click="() => this.onReextract()"
                  t-att-disabled="state.reextracting or state.promoting">
            <t t-if="state.reextracting"><t t-esc="t('button.reextracting')"/></t>
            <t t-else=""><t t-esc="t('button.reextract')"/></t>
          </button>
        </t>
        <t t-if="state.mode === 'ssh-url' and state.isEditable">
          <button class="code__btn code__btn--unpromote"
                  t-on-click="() => this.onUnpromote()"
                  t-att-disabled="state.unpromoting or state.promoting">
            <t t-if="state.unpromoting"><t t-esc="t('button.unpromoting')"/></t>
            <t t-else=""><t t-esc="t('button.exit_editing')"/></t>
          </button>
        </t>
        <!-- Disabled while a promotion, an exit or a re-extraction runs:
             each acts on the current slug and ends by reopening its copy,
             which a disconnect followed by another connect would replace. -->
        <button class="code__btn code__btn--disconnect"
                t-att-disabled="state.unpromoting or state.promoting or state.reextracting"
                t-on-click="() => this.onDisconnect()">
          <t t-esc="t('button.disconnect')"/>
        </button>
      </div>
    </div>

    <t t-if="state.baselineMismatch">
      <div class="code__warning code__warning--baseline">
        <strong><t t-esc="t('label.baseline_drifted')"/></strong> —
        <t t-esc="t('message.baseline_rebuilt')"/> (<em t-esc="state.promotedBuildId" />)<t t-esc="t('label.baseline_new_is')"/> <em t-esc="state.shippedBuildId" />.
        <button class="code__btn code__btn--baseline-update"
                t-on-click="() => this.onRepromoteBaseline()">
          <t t-esc="t('button.baseline_reset')"/>
        </button>
      </div>
    </t>

    <div class="code-browser__tabs">
      <button class="code-browser__tab"
              t-att-class="{ 'code-browser__tab--active': state.tab === 'files' }"
              t-on-click="() => this.onTabFiles()"><t t-esc="t('tab.files')"/></button>
      <button class="code-browser__tab"
              t-if="state.mode === 'ssh-path' or state.isEditable"
              t-att-class="{ 'code-browser__tab--active': state.tab === 'git' }"
              t-on-click="() => this.onTabGit()"><t t-esc="t('tab.git')"/></button>
    </div>

    <t t-if="state.error">
      <div class="code__error" t-esc="state.error" />
    </t>

    <!-- ── Files tab ──────────────────────────────── -->
    <t t-if="state.tab === 'files'">

      <!-- ── File viewer ── -->
      <t t-if="state.currentFilePath">

        <div class="code-viewer__header">
          <button class="code__btn code__btn--back" t-on-click="() => this.onCloseFile()">← <t t-esc="t('aria.back')"/></button>
          <span class="code-viewer__filename" t-esc="state.currentFileName" />
          <!-- language badge -->
          <t t-if="state.fileLang and state.fileLang !== 'image' and state.fileLang !== 'markdown' and state.fileLang !== ''">
            <span class="code-viewer__lang-badge" t-esc="state.fileLang" />
          </t>
          <!-- Markdown toggle -->
          <t t-if="state.fileLang === 'markdown'">
            <button class="code__btn code__btn--mode" t-on-click="() => this.onToggleViewMode()">
              <t t-if="state.fileViewMode === 'markdown'">⌨ <t t-esc="t('aria.code')"/></t>
              <t t-else=""><t t-esc="t('tab.preview')"/></t>
            </button>
          </t>
          <!-- Image toggle -->
          <t t-if="state.fileLang === 'image'">
            <button class="code__btn code__btn--mode" t-on-click="() => this.onToggleViewMode()">
              <t t-if="state.fileViewMode === 'image'"><t t-esc="t('tab.raw')"/></t>
              <t t-else=""><t t-esc="t('tab.image')"/></t>
            </button>
          </t>
          <!-- Settings menu (gear) — far right -->
          <div class="code-viewer__settings">
            <button class="code__btn code-viewer__settings-btn"
                    t-att-aria-expanded="state.settingsOpen ? 'true' : 'false'"
                    t-att-aria-label="t('aria.display_settings')"
                    t-on-click="onToggleSettings">⚙</button>
            <ul t-if="state.settingsOpen" class="code-viewer__settings-menu" role="menu">
              <li role="menuitemcheckbox" t-att-aria-checked="state.softWrap ? 'true' : 'false'">
                <label class="code-viewer__settings-row">
                  <input type="checkbox"
                         t-att-checked="state.softWrap"
                         t-on-change="onToggleSoftWrap" />
                  <span><t t-esc="t('label.soft_wrap')"/></span>
                </label>
              </li>
            </ul>
          </div>
        </div>

        <t t-if="state.fileLoading">
          <div class="code__spinner"><t t-esc="t('label.loading')"/></div>
        </t>

        <!-- Image view -->
        <t t-elif="state.fileViewMode === 'image'">
          <div class="code-viewer__image-wrap">
            <t t-if="state.fileImageSrc">
              <img t-att-src="state.fileImageSrc" class="code-viewer__image" alt="" />
            </t>
            <t t-else="">
              <div class="code__spinner"><t t-esc="t('message.loading_image')"/></div>
            </t>
          </div>
        </t>

        <!-- Markdown preview -->
        <t t-elif="state.fileViewMode === 'markdown'">
          <div class="code-viewer__markdown" t-out="state.fileMarkdownHtml" />
        </t>

        <!-- Code view (plain or highlighted) -->
        <t t-else="">
          <div class="code-viewer__code"
               t-att-class="{ 'code-viewer__code--soft-wrap': state.softWrap }">
            <t t-if="state.fileLines.length === 0">
              <div class="code__empty"><t t-esc="t('message.empty_file')"/></div>
            </t>
            <t t-foreach="state.fileLines" t-as="line" t-key="line_index">

              <!-- Editing line -->
              <t t-if="state.editingLineIndex === line_index">
                <div class="code-line code-line--editing">
                  <span class="code-line__num" t-esc="line_index + 1" />
                  <textarea class="code-line__input" rows="1" enterkeyhint="done"
                            t-att-id="'code-line-input-' + line_index"
                            t-model="state.editLineValue"
                            autocomplete="off" autocapitalize="none"
                            autocorrect="off" spellcheck="false"
                            t-on-input="(e) => this.fitLineEditor(e.target)"
                            t-on-keydown="(e) => this.onEditKeyDown(e, line_index)" />
                  <div class="code-line__edit-btns">
                    <button class="code__btn code__btn--save"
                            t-att-disabled="state.editSaving"
                            t-on-click="() => this.onSaveLine(line_index)">
                      <t t-if="state.editSaving">…</t><t t-else="">✓</t>
                    </button>
                    <button class="code__btn code__btn--cancel"
                            t-att-disabled="state.editSaving"
                            t-on-click="() => this.onCancelEdit()">✗</button>
                  </div>
                </div>
              </t>

              <!-- Normal line (highlighted or plain) -->
              <t t-else="">
                <div class="code-line">
                  <span class="code-line__num" t-esc="line_index + 1" />
                  <!-- highlighted HTML -->
                  <span t-if="state.fileHighlightedLines.length > 0"
                        class="code-line__content"
                        t-att-class="{ 'code-line__content--editable': this.canEditLines }"
                        t-out="state.fileHighlightedLines[line_index]"
                        t-on-click="() => this.canEditLines and this.onEditLine(line_index, line)" />
                  <!-- plain text -->
                  <span t-else=""
                        class="code-line__content"
                        t-att-class="{ 'code-line__content--editable': this.canEditLines }"
                        t-esc="line"
                        t-on-click="() => this.canEditLines and this.onEditLine(line_index, line)" />
                  <button class="code-line__add-note"
                          t-att-title="t('button.note_from_line')"
                          t-on-click.stop="() => this.onAddNoteFromLine(line_index, line)">+</button>
                </div>
              </t>

            </t>
          </div>
        </t>

      </t>

      <!-- ── File tree ── -->
      <t t-else="">

        <div class="code-tree__path-bar">
          <span class="code-tree__path-text" t-esc="state.currentDirPath || t('label.root_dir')" />
          <button class="code__btn code__btn--up"
                  t-if="this.canGoUp"
                  t-on-click="() => this.onDirUp()">↑</button>
        </div>

        <t t-if="state.dirLoading">
          <div class="code__spinner"><t t-esc="t('label.loading')"/></div>
        </t>
        <t t-else="">
          <ul class="code-tree__list">
            <t t-foreach="state.dirEntries" t-as="entry" t-key="entry.path">
              <li class="code-tree__item"
                  t-att-class="{ 'code-tree__item--dir': entry.type === 'dir', 'code-tree__item--file': entry.type === 'file' }"
                  t-on-click="() => this.onEntryClick(entry)">
                <span class="code-tree__icon">
                  <t t-if="entry.type === 'dir'">📁</t>
                  <t t-else="">📄</t>
                </span>
                <span class="code-tree__name" t-esc="entry.name" />
              </li>
            </t>
            <li class="code-tree__empty" t-if="state.dirEntries.length === 0"><t t-esc="t('message.empty_directory')"/></li>
          </ul>
        </t>

      </t>

    </t>

    <!-- ── Git tab (ssh-path only) ─────────────────── -->
    <!-- ── Editable-mode Git tab (manifest repo promoted) ── -->
    <t t-if="state.tab === 'git' and state.isEditable">
      <div class="code-git">

        <div class="code-git__section">
          <div class="code-git__section-header">
            <span><t t-esc="t('section.git_status')"/><em t-esc="this.branchLabel" /></span>
            <div class="code-git__header-btns">
              <button class="code__btn code__btn--refresh"
                      t-on-click="() => this.onEditGitRefresh()"><t t-esc="t('button.git_refresh')"/></button>
              <button class="code__btn code__btn--reset-all"
                      t-on-click="() => this.onEditGitResetAll()"
                      t-att-disabled="state.editGitStatus.modified.length === 0 and state.editGitStatus.untracked.length === 0 and state.editGitStatus.deleted.length === 0">
                <t t-esc="t('button.discard_all')"/>
              </button>
            </div>
          </div>

          <t t-if="state.editGitStatus.modified.length === 0 and state.editGitStatus.untracked.length === 0 and state.editGitStatus.staged.length === 0 and state.editGitStatus.deleted.length === 0">
            <div class="code-git__empty"><t t-esc="t('message.clean_tree')"/></div>
          </t>

          <t t-if="state.editGitStatus.modified.length > 0">
            <div class="code-git__group">
              <div class="code-git__group-header"><t t-esc="t('section.git_modified')"/><t t-esc="state.editGitStatus.modified.length" />)</div>
              <t t-foreach="state.editGitStatus.modified" t-as="fp" t-key="fp">
                <div class="code-git__file">
                  <button class="code-git__file-name code-git__file-name--modified"
                          t-on-click="() => this.onEditGitDiffFile(fp)">
                    <t t-esc="fp" />
                  </button>
                  <button class="code__btn code__btn--reset-file"
                          t-on-click="() => this.onEditGitResetFile(fp)">↶</button>
                </div>
              </t>
            </div>
          </t>

          <t t-if="state.editGitStatus.staged.length > 0">
            <div class="code-git__group">
              <div class="code-git__group-header"><t t-esc="t('section.git_staged')"/><t t-esc="state.editGitStatus.staged.length" />)</div>
              <t t-foreach="state.editGitStatus.staged" t-as="fp" t-key="fp">
                <div class="code-git__file">
                  <button class="code-git__file-name code-git__file-name--staged"
                          t-on-click="() => this.onEditGitDiffFile(fp)">
                    <t t-esc="fp" />
                  </button>
                </div>
              </t>
            </div>
          </t>

          <t t-if="state.editGitStatus.untracked.length > 0">
            <div class="code-git__group">
              <div class="code-git__group-header"><t t-esc="t('section.git_untracked')"/><t t-esc="state.editGitStatus.untracked.length" />)</div>
              <t t-foreach="state.editGitStatus.untracked" t-as="fp" t-key="fp">
                <div class="code-git__file">
                  <span class="code-git__file-name code-git__file-name--untracked" t-esc="fp" />
                </div>
              </t>
            </div>
          </t>

          <t t-if="state.editGitStatus.deleted.length > 0">
            <div class="code-git__group">
              <div class="code-git__group-header"><t t-esc="t('section.git_deleted')"/><t t-esc="state.editGitStatus.deleted.length" />)</div>
              <t t-foreach="state.editGitStatus.deleted" t-as="fp" t-key="fp">
                <div class="code-git__file">
                  <span class="code-git__file-name code-git__file-name--deleted" t-esc="fp" />
                  <button class="code__btn code__btn--reset-file"
                          t-on-click="() => this.onEditGitResetFile(fp)">↶</button>
                </div>
              </t>
            </div>
          </t>
        </div>

        <t t-if="state.editGitDiff">
          <div class="code-git__section">
            <div class="code-git__section-header">
              <span><t t-esc="t('section.git_diff')"/><em t-esc="state.editGitDiffFile" /></span>
            </div>
            <pre class="code-git__diff" t-esc="state.editGitDiff" />
          </div>
        </t>

        <div class="code-git__section">
          <div class="code-git__section-header">
            <span><t t-esc="t('label.commit')"/></span>
          </div>
          <input class="code-git__commit-input" type="text"
                 t-att-placeholder="t('placeholder.commit_message')"
                 t-model="state.editGitCommitMessage" />
          <button class="code__btn code__btn--commit"
                  t-on-click="() => this.onEditGitCommit()"
                  t-att-disabled="!state.editGitCommitMessage.trim()">
            <t t-esc="t('button.commit_edit')"/>
          </button>
        </div>

        <div class="code-git__section">
          <div class="code-git__section-header">
            <span><t t-esc="t('section.git_history')"/><t t-esc="state.editGitLog.length" />)</span>
          </div>
          <t t-if="state.editGitLog.length === 0">
            <div class="code-git__empty"><t t-esc="t('message.no_commit')"/></div>
          </t>
          <t t-foreach="state.editGitLog" t-as="commit" t-key="commit.sha">
            <div class="code-git__commit">
              <span class="code-git__commit-sha" t-esc="commit.sha.slice(0, 8)" />
              <span class="code-git__commit-msg" t-esc="commit.message" />
              <span class="code-git__commit-date" t-esc="commit.date.slice(0, 10)" />
            </div>
          </t>
        </div>
      </div>
    </t>

    <!-- ── SSH-path Git tab (existing) ── -->
    <t t-if="state.tab === 'git' and state.mode === 'ssh-path'">
      <div class="code-git">

        <div class="code-git__section">
          <div class="code-git__section-header">
            <span><t t-esc="t('section.git_status')"/><em t-esc="this.branchLabel" /></span>
            <div class="code-git__header-btns">
              <button class="code__btn code__btn--refresh"
                      t-att-disabled="state.gitLoading"
                      t-on-click="() => this.onGitRefresh()"><t t-esc="t('button.git_refresh')"/></button>
            </div>
          </div>
          <t t-if="state.gitLoading and !state.gitStatus">
            <div class="code__spinner"><t t-esc="t('label.loading')"/></div>
          </t>
          <t t-elif="state.gitStatus">
            <pre class="code-git__status" t-esc="state.gitStatus" />
          </t>
          <t t-else="">
            <div class="code-git__clean"><t t-esc="t('message.no_change')"/></div>
          </t>
        </div>

        <div class="code-git__section">
          <div class="code-git__section-header"><t t-esc="t('section.git_branches')"/></div>
          <ul class="code-git__branches">
            <t t-foreach="state.gitBranches" t-as="branch" t-key="branch.name">
              <li class="code-git__branch" t-att-class="{ 'code-git__branch--current': branch.current }">
                <span class="code-git__branch-name"
                      t-esc="branch.current ? '→ ' + branch.name : branch.name" />
                <button class="code__btn code__btn--checkout"
                        t-if="!branch.current"
                        t-att-disabled="state.gitLoading"
                        t-on-click="() => this.onGitCheckout(branch.name)"><t t-esc="t('button.checkout')"/></button>
              </li>
            </t>
          </ul>
        </div>

        <div class="code-git__section">
          <div class="code-git__section-header"><t t-esc="t('label.commit_add_all')"/></div>
          <textarea class="code-git__msg-input"
                    t-att-placeholder="t('placeholder.commit_message_dots')"
                    t-model="state.gitCommitMessage"
                    rows="3" />
          <button class="code__btn code__btn--primary"
                  t-att-disabled="state.gitLoading or !state.gitCommitMessage.trim()"
                  t-on-click="() => this.onGitCommit()">
            <t t-if="state.gitLoading"><t t-esc="t('label.in_progress')"/></t><t t-else=""><t t-esc="t('button.do_commit')"/></t>
          </button>
        </div>

        <t t-if="state.gitOutput">
          <div class="code-git__section">
            <div class="code-git__section-header"><t t-esc="t('section.output')"/></div>
            <pre class="code-git__output" t-esc="state.gitOutput" />
          </div>
        </t>

        <div class="code-git__section">
          <div class="code-git__section-header"><t t-esc="t('section.history')"/></div>
          <ul class="code-git__log">
            <t t-foreach="state.gitLog" t-as="commit" t-key="commit.hash">
              <li class="code-git__commit">
                <div class="code-git__commit-top">
                  <span class="code-git__commit-hash" t-esc="commit.shortHash" />
                  <span class="code-git__commit-subject" t-esc="commit.subject" />
                </div>
                <div class="code-git__commit-meta">
                  <t t-esc="commit.author" /> · <t t-esc="commit.date" />
                </div>
                <button class="code__btn code__btn--checkout code__btn--sm"
                        t-att-disabled="state.gitLoading"
                        t-on-click="() => this.onGitCheckout(commit.hash)"><t t-esc="t('button.checkout')"/></button>
              </li>
            </t>
            <li class="code-git__empty"
                t-if="state.gitLog.length === 0 and !state.gitLoading"><t t-esc="t('message.no_commit')"/></li>
          </ul>
        </div>

      </div>
    </t>

  </t>
</div>
    `;

    static components = { HeadingComponent };

    get breadcrumbs() { return BREADCRUMBS; }

    shortRevision(revision: string): string { return shortRevision(revision); }

    /**
     * The revision shown beside the repo name. A bundle and a manifest repo
     * also say whether they are read-only or editable; `state.currentBranch`
     * holds the bare revision (empty for a bundle), or the branch over SSH.
     */
    get branchLabel(): string {
        const { mode, currentBranch, isEditable } = this.state;
        if (mode === "ssh-path") return currentBranch;
        const access = this.t(isEditable ? "label.editing_paren" : "label.read_only_paren");
        return currentBranch ? `${shortRevision(currentBranch)} ${access}` : access;
    }

    private _codeService: CodeService | null = null;
    private _bundleService: BundleCodeService | null = null;
    private _repoFs: RepoFs | null = null;

    // ── Reader interface ──────────────────────────────────────────────────────

    private get _reader(): {
        listDir(p: string): Promise<DirEntry[]>;
        readFile(p: string): Promise<string>;
    } {
        if (this.state.mode === "ssh-path") return this._codeService!;
        if (this._repoFs) return this._repoFs;
        return this._bundleService!;
    }

    /** Lines open for editing over SSH and in a promoted (editable) repo. */
    get canEditLines(): boolean {
        return this.state.mode === "ssh-path" || this.state.isEditable;
    }

    get canGoUp(): boolean {
        if (this.state.mode !== "ssh-path") return this.state.currentDirPath !== "";
        return this.state.currentDirPath !== this.state.repoPath;
    }

    get connectDisabled(): boolean {
        if (this.state.mode === "bundle") return false;
        if (this.state.mode === "ssh-url") return !this.selectedOrphan && !this.state.repoPath.trim();
        return !this.state.selectedServerId || !this.state.repoPath.trim();
    }

    /**
     * Manifest projects filtered by text query only (used for the N/total count
     * before the version/org filters are applied).
     * @deprecated Use filteredProjectsAll for the actual display list.
     */
    get filteredProjects(): ManifestProject[] {
        return this.filteredProjectsAll;
    }

    /**
     * Display name for the currently-selected manifest project.
     * Returns an empty string when nothing is selected via a chip.
     */
    get selectedProjectName(): string {
        if (!this.state.selectedSlug) return "";
        const p = this.state.manifestProjects.find((m: ManifestProject) => m.slug === this.state.selectedSlug);
        return p ? p.name : this.selectedOrphan;
    }

    /**
     * Slug of the selected editable repository the shipped manifest no
     * longer lists, or "" when the selection is not one of them.
     */
    get selectedOrphan(): string {
        const sel = this.state.selectedSlug;
        return sel && this.state.orphanSlugs.includes(sel) ? sel : "";
    }

    /**
     * Odoo version of the currently-selected project (e.g. "18.0"), or "" if
     * the project has no version prefix or nothing is selected.
     */
    get selectedProjectVersion(): string {
        if (!this.state.selectedSlug) return "";
        const p = this.state.manifestProjects.find((m: ManifestProject) => m.slug === this.state.selectedSlug);
        return p ? odooVersionOf(p.path) : "";
    }

    /** Odoo version of a project derived from its manifest path, for use in templates. */
    versionOf(proj: ManifestProject): string {
        return odooVersionOf(proj.path);
    }

    /**
     * Projects after applying the text filter, version filter, and org filter.
     * The selected project is never excluded regardless of active filters.
     */
    get filteredProjectsAll(): ManifestProject[] {
        const sel = this.state.selectedSlug;
        const vf = this.state.versionFilter;
        const of_ = this.state.orgFilter;
        // Text filter already keeps the selected project.
        const textFiltered = filterRepos(
            this.state.manifestProjects,
            this.state.repoFilter,
            sel,
        );
        return textFiltered.filter((p) => {
            if (p.slug === sel) return true;
            if (vf) {
                const pv = odooVersionOf(p.path);
                if (vf === "__other__" ? pv !== "" : pv !== vf) return false;
            }
            if (of_) {
                try {
                    const org = new URL(p.url).pathname.split("/").filter(Boolean)[0] ?? "";
                    if (org !== of_) return false;
                } catch { return false; }
            }
            return true;
        });
    }

    /**
     * Projects grouped by Odoo version for display. Only groups that contain
     * at least one project (after all filters) are returned.
     */
    get groupedRepos(): RepoGroup[] {
        return groupByVersion(this.filteredProjectsAll).filter((g) => g.projects.length > 0);
    }

    /**
     * Sorted unique Odoo versions across ALL manifest projects (not filtered),
     * used to populate the version filter chips so they never disappear mid-typing.
     */
    get availableVersions(): string[] {
        return allVersions(this.state.manifestProjects);
    }

    /**
     * Sorted unique organisations across ALL manifest projects (not filtered).
     */
    get availableOrgs(): string[] {
        return allOrgs(this.state.manifestProjects);
    }

    /**
     * Whether a group identified by `key` is currently expanded.
     * Auto-rule: expand when any filter is active or when the group contains
     * the selected project; the user can override via `onToggleGroup`.
     */
    isGroupExpanded(key: string): boolean {
        const explicit = this.state.expandedGroups[key];
        if (explicit !== undefined) return explicit;
        // Auto: expand when any filter is active.
        if (this.state.repoFilter || this.state.versionFilter || this.state.orgFilter) return true;
        // Auto: expand when this group holds the selection.
        if (this.state.selectedSlug) {
            const p = this.state.manifestProjects.find(
                (m: ManifestProject) => m.slug === this.state.selectedSlug,
            );
            if (p) {
                const pKey = odooVersionOf(p.path) || "";
                if (pKey === key) return true;
            }
        }
        return false;
    }

    onToggleGroup(key: string): void {
        this.state.expandedGroups = {
            ...this.state.expandedGroups,
            [key]: !this.isGroupExpanded(key),
        };
    }

    onVersionFilter(v: string): void {
        this.state.versionFilter = this.state.versionFilter === v ? "" : v;
        // Clear forced group states so auto-expand takes over.
        this.state.expandedGroups = {};
    }

    onOrgFilter(o: string): void {
        this.state.orgFilter = this.state.orgFilter === o ? "" : o;
        this.state.expandedGroups = {};
    }

    // ── Setup ─────────────────────────────────────────────────────────────────

    async setup() {
        this.state = useState({
            phase: "setup" as Phase,
            mode: this._readModePref(),

            servers: [] as Server[],
            selectedServerId: "",
            repoPath: "",
            error: "",
            loading: false,

            serverWorkspaces: [] as Workspace[],
            workspacesLoading: false,
            manifestProjects: [] as ManifestProject[],
            // Editable repos the shipped manifest does not list.
            orphanSlugs: [] as string[],
            repoFilter: "",
            selectedSlug: "",
            versionFilter: "",
            orgFilter: "",
            // Tracks which groups have been explicitly toggled by the user.
            // true = forced open, false = forced closed; absent = auto rule.
            expandedGroups: {} as Record<string, boolean>,
            bundleTarget: "mobile" as BundleTarget,

            tab: "files" as BrowserTab,
            serverLabel: "",
            currentBranch: "",

            currentDirPath: "",
            dirEntries: [] as DirEntry[],
            dirLoading: false,

            currentFilePath: "",
            currentFileName: "",
            fileLang: "" as FileLang,
            fileLines: [] as string[],
            fileHighlightedLines: [] as Html[],
            fileViewMode: "code" as FileViewMode,
            fileMarkdownHtml: null as Html | null,
            fileImageSrc: "",
            fileLoading: false,

            editingLineIndex: -1,
            editLineValue: "",
            editSaving: false,

            gitStatus: "",
            gitLog: [] as GitCommit[],
            gitBranches: [] as GitBranch[],
            gitCommitMessage: "",
            gitLoading: false,
            gitOutput: "",

            // Edit-mode (manifest repo promoted to Data + git baseline)
            currentSlug: "",
            currentArchiveUrl: "",
            isEditable: false,
            promoting: false,
            // Set from the click on "Exit editing" until the view is read-only again.
            unpromoting: false,
            reextracting: false,
            // Last progress event of RepoExtractorService; total 0 hides the bar.
            extractProgress: { written: 0, total: 0 },
            baselineMismatch: false,
            shippedBuildId: "",
            promotedBuildId: "",
            // Editable git UI state
            editGitStatus: { modified: [] as string[], untracked: [] as string[],
                             staged: [] as string[], deleted: [] as string[] },
            editGitDiff: "",
            editGitDiffFile: "",
            editGitCommitMessage: "",
            editGitLog: [] as GitCommit[],

            // Display settings (gear menu in the file viewer)
            settingsOpen: false,
            softWrap: this._readSoftWrapPref(),
        });

        onWillDestroy(async () => { await this._codeService?.disconnect(); });
        const offProgress = this.env.repoExtractorService?.onProgress((p: ExtractProgress) => {
            this.state.extractProgress = { written: p.written, total: p.total ?? 0 };
        });
        onWillDestroy(() => offProgress?.());

        this.state.servers = await this.serverService.getServers();

        let manifestLoaded = false;
        try {
            const res = await fetch("/repos/manifest.json");
            if (res.ok) {
                this.state.manifestProjects = await res.json();
                manifestLoaded = true;
            }
        } catch { /* dev server: no manifest */ }
        await this._refreshOrphans();
        // Without the manifest every Cache copy would look unlisted.
        if (manifestLoaded) void this._pruneUnlistedExtractions();

        // Deep-link from /options/features (or any other caller):
        //   /options/code?target=mobile&path=src/services/foo.ts
        //   /options/code?target=erplibre&path=mobile/erplibre_home_mobile/android/...
        // Auto-connect the requested bundle and jump straight to the file.
        try {
            const params = new URLSearchParams(window.location.search);
            const wantPath = params.get("path");
            const wantTarget = params.get("target");
            if (wantPath) {
                this.state.mode = "bundle";
                this.state.bundleTarget =
                    wantTarget === "erplibre" || wantTarget === "test"
                        ? wantTarget
                        : "mobile";
                await this._connectBundle();
                const slash = wantPath.lastIndexOf("/");
                const dir = slash >= 0 ? wantPath.slice(0, slash) : "";
                const name = slash >= 0 ? wantPath.slice(slash + 1) : wantPath;
                if (dir) await this._loadDir(dir);
                await this._loadFile(wantPath, name);
            }
        } catch (e) {
            this.state.error = e instanceof Error ? e.message : String(e);
        }
    }

    // ── Mode / server ─────────────────────────────────────────────────────────

    onModeChange(mode: Mode): void {
        this.state.mode = mode;
        try { localStorage.setItem(MODE_PREF_KEY, mode); }
        catch { /* storage unavailable: the choice lasts this opening only */ }
        this.state.error = "";
        this.state.repoPath = "";
        this.state.repoFilter = "";
        this.state.selectedSlug = "";
        this.state.versionFilter = "";
        this.state.orgFilter = "";
        this.state.expandedGroups = {};
        this.state.serverWorkspaces = [];
    }

    /**
     * Toggles chip selection. Clicking the active chip deselects it.
     * Selecting a chip also sets `repoPath` to the project URL so the input
     * reflects the selection and `connectDisabled` works without change.
     */
    onChipClick(proj: ManifestProject): void {
        if (this.state.selectedSlug === proj.slug) {
            this.state.selectedSlug = "";
        } else {
            this.state.selectedSlug = proj.slug;
            this.state.repoPath = proj.url;
        }
    }

    /**
     * Called whenever the user edits the Git URL input directly.
     * Clears the chip selection so the connection will use the typed URL.
     */
    onRepoUrlInput(): void {
        this.state.selectedSlug = "";
    }

    /** Toggles the selection of an editable repository the manifest no longer lists. */
    onOrphanClick(slug: string): void {
        this.state.selectedSlug = this.state.selectedSlug === slug ? "" : slug;
        this.state.repoPath = "";
    }

    /**
     * Lists the editable repositories the shipped manifest does not list.
     * They stay reachable from the Git URL setup, so edit mode can be left.
     */
    private async _refreshOrphans(): Promise<void> {
        const listed = new Set(this.state.manifestProjects.map((p: ManifestProject) => p.slug));
        try {
            const slugs: string[] = await this.env.repoEditService.listEditableSlugs();
            this.state.orphanSlugs = slugs.filter((s) => !listed.has(s));
        } catch (e) {
            console.warn("[code] editable repositories not listed:", e);
            this.state.orphanSlugs = [];
        }
    }

    /**
     * Removes the Cache extractions of slugs the shipped manifest does not
     * list. They are regenerable; Data copies are not touched.
     */
    private async _pruneUnlistedExtractions(): Promise<void> {
        try {
            await this.env.repoExtractorService?.pruneExcept(
                this.state.manifestProjects.map((p: ManifestProject) => p.slug),
            );
        } catch (e) {
            console.warn("[code] Cache extractions not pruned:", e);
        }
    }

    async onServerChange(): Promise<void> {
        this.state.repoPath = "";
        this.state.serverWorkspaces = [];
        if (!this.state.selectedServerId) return;
        const [host, username] = this.state.selectedServerId.split("|");
        this.state.workspacesLoading = true;
        try {
            this.state.serverWorkspaces = await this.serverService.getWorkspaces({ host, username });
        } catch {
            this.state.serverWorkspaces = [];
        } finally {
            this.state.workspacesLoading = false;
        }
    }

    // ── Connect ───────────────────────────────────────────────────────────────

    async onConnect(): Promise<void> {
        this.state.error = "";
        this.state.loading = true;
        try {
            if (this.state.mode === "bundle")   await this._connectBundle();
            else if (this.state.mode === "ssh-url") await this._connectSshUrl();
            else                                await this._connectSshPath();
        } catch (err: unknown) {
            this.state.error = err instanceof Error ? err.message : this.t("message.connect_failed");
            await this._codeService?.disconnect();
            this._codeService = null;
        } finally {
            this.state.loading = false;
            this._clearExtractProgress();
        }
    }

    private async _connectBundle(): Promise<void> {
        const target: BundleTarget = this.state.bundleTarget;
        // A table rather than a nested ternary: the next target is added
        // without rereading the condition.
        const BUNDLES = {
            mobile: { url: "/repo", label: "label.bundle_mobile_desc" },
            erplibre: { url: "/erplibre", label: "label.bundle_erplibre_desc" },
            test: { url: "/test", label: "label.bundle_test_desc" },
        } as const;
        const bundle = BUNDLES[target] ?? BUNDLES.mobile;
        this._bundleService = new BundleCodeService(bundle.url);
        await this._bundleService.initialize();
        this.state.serverLabel = this.t(bundle.label);
        this.state.currentBranch = "";
        await this._loadDir("");
        this.state.phase = "browser";
    }

    private async _connectSshUrl(): Promise<void> {
        if (this.selectedOrphan) return this._connectOrphan(this.selectedOrphan);
        const url = this.state.repoPath.trim();
        let project: ManifestProject | undefined;

        if (this.state.selectedSlug) {
            // User picked a chip: resolve by slug, which is always unique.
            project = this.state.manifestProjects.find((p: ManifestProject) => p.slug === this.state.selectedSlug);
        } else {
            // User typed a URL manually.
            const matches = this.state.manifestProjects.filter((p: ManifestProject) => p.url === url);
            if (matches.length > 1) {
                // Several Odoo-version variants share this URL; the user must
                // pick the desired version via the chip list.
                throw new Error(this.t("message.multiple_repos_same_url"));
            }
            project = matches[0];
        }

        if (!project) {
            throw new Error(this.t("message.url_not_in_bundle"));
        }
        this._repoFs = await getRepoFs(
            project,
            this.env.repoExtractorService,
            this.env.repoEditService,
        );
        this.state.currentSlug = project.slug;
        this.state.currentArchiveUrl = `/${project.archive}`;
        this.state.isEditable = await this.env.repoEditService.isEditable(project.slug);
        await this._refreshBaselineStatus();
        this.state.serverLabel = project.name;
        this.state.currentBranch = project.revision;
        await this._loadDir("");
        this.state.phase = "browser";
    }

    /**
     * Opens, in edit mode, an editable repository the shipped manifest no
     * longer lists, from its Data copy. It has no archive: no
     * read-only view, no re-promotion on a new build.
     */
    private async _connectOrphan(slug: string): Promise<void> {
        this._repoFs = await getEditableRepoFs(slug, this.env.repoEditService);
        this.state.currentSlug = slug;
        this.state.currentArchiveUrl = "";
        this.state.isEditable = true;
        await this._refreshBaselineStatus();
        this.state.serverLabel = slug;
        this.state.currentBranch = "";
        await this._loadDir("");
        this.state.phase = "browser";
    }

    // ── Edit-mode promotion ────────────────────────────────────────────────────

    async onPromoteEdit(): Promise<void> {
        if (this.state.promoting || this.state.isEditable) return;
        if (!this.state.currentSlug || !this.state.currentArchiveUrl) {
            this.state.error = this.t("message.promote_no_repo");
            return;
        }
        this.state.promoting = true;
        this.state.error = "";
        try {
            await this.env.repoEditService.promoteToEditable(
                this.state.currentSlug,
                this.state.currentArchiveUrl,
            );
            // Switch _repoFs to EditableCodeService for this slug.
            const project = this.state.manifestProjects.find(
                (p: ManifestProject) => p.slug === this.state.currentSlug,
            );
            if (project) {
                this._repoFs = await getRepoFs(
                    project,
                    this.env.repoExtractorService,
                    this.env.repoEditService,
                );
            }
            this.state.isEditable = true;
            await this._refreshBaselineStatus();
            await this._loadDir(this.state.currentDirPath);
        } catch (e) {
            this.state.error = this.t("message.promote_failed", { error: errorText(e) });
        } finally {
            this.state.promoting = false;
            this._clearExtractProgress();
        }
    }

    /**
     * Rebuilds the Cache copy of the read-only manifest repo shown (a copy
     * the user deems corrupt), then reopens it and reloads the current
     * directory. The progress bar follows the extraction.
     */
    async onReextract(): Promise<void> {
        if (this.state.reextracting || this.state.promoting || this.state.isEditable) return;
        if (!this.state.currentSlug || !this.state.currentArchiveUrl) return;
        const project = this.state.manifestProjects.find(
            (p: ManifestProject) => p.slug === this.state.currentSlug,
        );
        this.state.reextracting = true;
        this.state.error = "";
        try {
            // The archive holds exactly the project's files.
            await this.env.repoExtractorService.forceReextract(
                this.state.currentSlug,
                this.state.currentArchiveUrl,
                { total: project?.fileCount },
            );
            if (project) {
                this._repoFs = await getRepoFs(
                    project,
                    this.env.repoExtractorService,
                    this.env.repoEditService,
                );
            }
            await this._loadDir(this.state.currentDirPath);
        } catch (e) {
            this.state.error = `${this.t("message.reextract_failed")} ${errorText(e)}`;
        } finally {
            this.state.reextracting = false;
            this._clearExtractProgress();
        }
    }

    /**
     * Hides the extraction bar. Every action that may extract a copy calls
     * it when it ends, failed or not: the last progress event stays in
     * state, and a bar left at its total reads as work still going on.
     */
    private _clearExtractProgress(): void {
        this.state.extractProgress = { written: 0, total: 0 };
    }

    /**
     * After loading or promotion, compare the stored editable baseline build_id
     * to the currently-shipped build_id. Sets state.baselineMismatch when the
     * developer has rebuilt the app since the user promoted this repo. A repo
     * without a shipped archive never mismatches: nothing could re-promote it.
     */
    private async _refreshBaselineStatus(): Promise<void> {
        if (!this.state.isEditable || !this.state.currentSlug || !this.state.currentArchiveUrl) {
            this.state.baselineMismatch = false;
            this.state.shippedBuildId = "";
            this.state.promotedBuildId = "";
            return;
        }
        try {
            const meta = await this.env.repoEditService.getEditableMeta(this.state.currentSlug);
            const shipped = await this.env.repoEditService.getShippedBuildId();
            this.state.promotedBuildId = meta?.build_id ?? "";
            this.state.shippedBuildId = shipped;
            this.state.baselineMismatch = isBaselineStale(meta, shipped);
        } catch (e) {
            console.warn("[code] baseline status check failed:", e);
            this.state.baselineMismatch = false;
        }
    }

    /**
     * Replaces the editable copy with one of the newly shipped baseline:
     * deletes the copy, .git included, then promotes again. The deletion
     * asks the same question as leaving edit mode, worded for the reset.
     */
    async onRepromoteBaseline(): Promise<void> {
        if (!(await this._confirmAndUnpromote(BASELINE_RESET_KEYS))) return;
        await this.onPromoteEdit();
    }

    /** Leaves edit mode, after the question of `_confirmAndUnpromote`. */
    async onUnpromote(): Promise<void> {
        await this._confirmAndUnpromote(EXIT_EDITING_KEYS);
    }

    /**
     * Deletes the editable copy. When it holds uncommitted edits or commits
     * after the baseline, one confirmation worded from `keys` names what
     * would be lost, and unpromote then deletes it with `force`; otherwise
     * nothing is asked. True once the copy is deleted; false when the user
     * refuses, the copy cannot be read, or the deletion fails.
     */
    private async _confirmAndUnpromote(keys: LossQuestionKeys): Promise<boolean> {
        if (this.state.unpromoting || !this.state.isEditable || !this.state.currentSlug) return false;
        const slug = this.state.currentSlug;
        this.state.unpromoting = true;
        try {
            let question: string | null;
            try {
                const dirty = await this.env.repoEditService.hasUncommittedChanges(slug);
                const commits = await this.env.repoEditService.localCommitCount(slug);
                question = this._lossQuestion(keys, dirty, commits);
            } catch (e) {
                this.state.error = this.t("message.unpromote_failed", { error: errorText(e) });
                return false;
            }
            if (question && !window.confirm(question)) return false;
            return await this._unpromote(question !== null);
        } finally {
            this.state.unpromoting = false;
            this._clearExtractProgress();
        }
    }

    /**
     * The confirmation asked before deleting the editable copy: it names
     * the local commits and the uncommitted edits that would be lost, or is
     * null when there are neither.
     */
    private _lossQuestion(keys: LossQuestionKeys, dirty: boolean, commits: number): string | null {
        if (commits === 0) return dirty ? this.t(keys.dirty) : null;
        const count = { count: commits };
        if (dirty) return this.t(commits === 1 ? keys.dirtyOne : keys.dirtyOther, count);
        return this.t(commits === 1 ? keys.one : keys.other, count);
    }

    /**
     * Runs the unpromotion and switches the view back to read-only, on the
     * Files tab since the Git tab exists only in edit mode; false on failure.
     * A repository the shipped manifest does not list has no read-only view:
     * the tool returns to the setup, its slug gone from the orphan list.
     */
    private async _unpromote(force: boolean): Promise<boolean> {
        if (!this.state.isEditable || !this.state.currentSlug) return false;
        try {
            await this.env.repoEditService.unpromote(this.state.currentSlug, { force });
            this.state.isEditable = false;
            // A read-only copy has no baseline: the warning and its reset go.
            await this._refreshBaselineStatus();
            this.state.tab = "files";
            const project = this.state.manifestProjects.find(
                (p: ManifestProject) => p.slug === this.state.currentSlug,
            );
            if (!project) {
                await this.onDisconnect();
                await this._refreshOrphans();
                return true;
            }
            this._repoFs = await getRepoFs(
                project,
                this.env.repoExtractorService,
                this.env.repoEditService,
            );
            await this._loadDir(this.state.currentDirPath);
            await this._reloadOpenFile();
            return true;
        } catch (e) {
            this.state.error = this.t("message.unpromote_failed", { error: errorText(e) });
            return false;
        }
    }

    private async _connectSshPath(): Promise<void> {
        const [host, username] = this.state.selectedServerId.split("|");
        const server = await this.serverService.getMatch({ host, username });
        const label = server.label || server.host;
        this.state.serverLabel = `${label} (${server.username}@${server.host})`;

        this._codeService = new CodeService();
        await this._codeService.connect(server);

        let repoPath = this.state.repoPath.trim();
        if (repoPath.startsWith("~/")) {
            const { lines } = await (this._codeService as any).collect("echo $HOME");
            const home = lines[0]?.trim() ?? "";
            if (home) repoPath = home + repoPath.slice(1);
        }
        this.state.repoPath = repoPath;
        this.state.currentBranch = await this._codeService.gitCurrentBranch(repoPath);
        await this._loadDir(repoPath);
        this.state.phase = "browser";
    }

    async onDisconnect(): Promise<void> {
        await this._codeService?.disconnect();
        this._codeService = null;
        this._bundleService = null;
        this._repoFs = null;
        this.state.currentSlug = "";
        this.state.currentArchiveUrl = "";
        this.state.selectedSlug = "";
        this.state.isEditable = false;
        this.state.baselineMismatch = false;
        this._clearExtractProgress();
        this.state.phase = "setup";
        this.state.error = "";
        this.state.currentFilePath = "";
        this.state.fileLines = [];
        this.state.fileHighlightedLines = [];
        this.state.gitOutput = "";
    }

    // ── File tree ─────────────────────────────────────────────────────────────

    private async _loadDir(dirPath: string): Promise<void> {
        if (!this._reader) return;
        this.state.dirLoading = true;
        this.state.dirEntries = [];
        this.state.error = "";
        try {
            this.state.dirEntries = await this._reader.listDir(dirPath);
            this.state.currentDirPath = dirPath;
        } catch (err: unknown) {
            this.state.error = err instanceof Error ? err.message : this.t("message.read_dir_failed");
        } finally {
            this.state.dirLoading = false;
        }
    }

    async onEntryClick(entry: DirEntry): Promise<void> {
        if (entry.type === "dir") await this._loadDir(entry.path);
        else await this._loadFile(entry.path, entry.name);
    }

    async onDirUp(): Promise<void> {
        let parent: string;
        if (this.state.mode !== "ssh-path") {
            parent = this.state.currentDirPath.includes("/")
                ? this.state.currentDirPath.slice(0, this.state.currentDirPath.lastIndexOf("/"))
                : "";
        } else {
            parent = this.state.currentDirPath.replace(/\/[^/]+\/?$/, "") || "/";
        }
        await this._loadDir(parent);
    }

    onTabFiles(): void { this.state.tab = "files"; this.state.error = ""; }

    async onTabGit(): Promise<void> {
        this.state.tab = "git";
        this.state.error = "";
        if (this.state.mode === "ssh-path") {
            await this.onGitRefresh();
        } else if (this.state.isEditable) {
            await this.onEditGitRefresh();
        }
    }

    // ── Edit-mode git ops (manifest repo promoted to Data + git baseline) ─

    private _editableSvc(): import("../../../services/editableCodeService").EditableCodeService {
        if (!this._repoFs || !("status" in (this._repoFs as object))) {
            throw new Error(this.t("message.not_in_edit_mode"));
        }
        return this._repoFs as import("../../../services/editableCodeService").EditableCodeService;
    }

    async onEditGitRefresh(): Promise<void> {
        if (!this.state.isEditable) return;
        try {
            const svc = this._editableSvc();
            this.state.editGitStatus = await svc.status();
            this.state.editGitLog = await svc.log({ limit: 20 });
            // If a file is currently selected for diff, refresh its diff too.
            if (this.state.editGitDiffFile) {
                this.state.editGitDiff = await svc.diff(this.state.editGitDiffFile);
            }
        } catch (e) {
            this.state.error = this.t("message.git_refresh_failed", { error: errorText(e) });
        }
    }

    async onEditGitDiffFile(filepath: string): Promise<void> {
        try {
            this.state.editGitDiffFile = filepath;
            this.state.editGitDiff = await this._editableSvc().diff(filepath);
        } catch (e) {
            this.state.error = this.t("message.git_diff_failed", { error: errorText(e) });
        }
    }

    async onEditGitCommit(): Promise<void> {
        const msg = (this.state.editGitCommitMessage ?? "").trim();
        if (!msg) {
            this.state.error = this.t("message.commit_message_required");
            return;
        }
        try {
            const sha = await this._editableSvc().commit(msg);
            this.state.editGitCommitMessage = "";
            this.state.editGitDiff = "";
            this.state.editGitDiffFile = "";
            this.state.error = "";
            console.log(`[code] commit ${sha.slice(0, 8)}: ${msg}`);
            await this.onEditGitRefresh();
        } catch (e) {
            this.state.error = this.t("message.commit_error", { error: errorText(e) });
        }
    }

    async onEditGitResetFile(filepath: string): Promise<void> {
        const ok = window.confirm(this.t("dialog.discard_file_confirm", { file: filepath }));
        if (!ok) return;
        try {
            await this._editableSvc().resetFile(filepath);
            if (this.state.editGitDiffFile === filepath) {
                this.state.editGitDiff = "";
                this.state.editGitDiffFile = "";
            }
            await this._reloadOpenFile();
            await this.onEditGitRefresh();
        } catch (e) {
            this.state.error = this.t("message.reset_failed", { error: errorText(e) });
        }
    }

    async onEditGitResetAll(): Promise<void> {
        const ok = window.confirm(this.t("dialog.discard_all_confirm"));
        if (!ok) return;
        try {
            await this._editableSvc().resetAll();
            this.state.editGitDiff = "";
            this.state.editGitDiffFile = "";
            await this._reloadOpenFile();
            await this.onEditGitRefresh();
        } catch (e) {
            this.state.error = this.t("message.reset_all_failed", { error: errorText(e) });
        }
    }

    // ── File viewer ───────────────────────────────────────────────────────────

    /** Opens a file in the viewer; false when it could not be read. */
    private async _loadFile(filePath: string, fileName: string): Promise<boolean> {
        this.state.fileLoading = true;
        this.state.currentFilePath = filePath;
        this.state.currentFileName = fileName;
        this.state.fileLines = [];
        this.state.fileHighlightedLines = [];
        this.state.fileImageSrc = "";
        this.state.fileMarkdownHtml = null;
        this.state.editingLineIndex = -1;
        this.state.error = "";

        const lang = detectFileLang(fileName);
        this.state.fileLang = lang;

        // Set default view mode
        if (lang === "markdown")   this.state.fileViewMode = "markdown";
        else if (lang === "image") this.state.fileViewMode = "image";
        else                       this.state.fileViewMode = "code";

        try {
            if (lang === "image") {
                // Resolve image source
                if (this.state.mode === "ssh-path" && this._codeService) {
                    const b64 = await this._codeService.readFileAsBase64(filePath);
                    const mime = imageMime(fileName);
                    this.state.fileImageSrc = `data:${mime};base64,${b64}`;
                } else if (this._bundleService) {
                    this.state.fileImageSrc = this._bundleService.getFileUrl(filePath);
                }
            } else {
                // Text file
                const content = await this._reader.readFile(filePath);
                const lines = content.split("\n");
                if (lines[lines.length - 1] === "") lines.pop();
                this.state.fileLines = lines;

                if (lang === "markdown") {
                    this.state.fileMarkdownHtml = markup(renderMarkdown(content));
                } else if (supportsHighlight(lang)) {
                    this.state.fileHighlightedLines = highlightLines(lines, lang).map((h) => markup(h));
                }
            }
            return true;
        } catch (err: unknown) {
            this.state.error = err instanceof Error ? err.message : this.t("message.read_file_failed");
            return false;
        } finally {
            this.state.fileLoading = false;
        }
    }

    /**
     * Re-reads the file open in the viewer from the current reader, after an
     * operation that rewrote the working copy or switched readers, so a line
     * edit never writes back content that is gone. A line being edited is
     * cancelled; a file the reader no longer has is closed.
     */
    private async _reloadOpenFile(): Promise<void> {
        this.onCancelEdit();
        const path = this.state.currentFilePath;
        if (!path) return;
        if (!(await this._loadFile(path, this.state.currentFileName))) this.onCloseFile();
    }

    onCloseFile(): void {
        this.state.currentFilePath = "";
        this.state.currentFileName = "";
        this.state.fileLines = [];
        this.state.fileHighlightedLines = [];
        this.state.editingLineIndex = -1;
        this.state.error = "";
    }

    onToggleViewMode(): void {
        if (this.state.fileLang === "markdown") {
            this.state.fileViewMode = this.state.fileViewMode === "markdown" ? "code" : "markdown";
            if (this.state.fileViewMode === "markdown" && !this.state.fileMarkdownHtml) {
                this.state.fileMarkdownHtml = markup(renderMarkdown(this.state.fileLines.join("\n")));
            }
        } else if (this.state.fileLang === "image") {
            this.state.fileViewMode = this.state.fileViewMode === "image" ? "code" : "image";
        }
    }

    // ── Display settings (gear menu) ──────────────────────────────────────────

    onToggleSettings(): void {
        this.state.settingsOpen = !this.state.settingsOpen;
    }

    onToggleSoftWrap(): void {
        this.state.softWrap = !this.state.softWrap;
        this._writeSoftWrapPref(this.state.softWrap);
    }

    /** The last mode chosen, or "bundle" when none or an unknown one is stored. */
    private _readModePref(): Mode {
        try {
            const stored = localStorage.getItem(MODE_PREF_KEY);
            return MODES.find((m) => m === stored) ?? "bundle";
        } catch {
            return "bundle";
        }
    }

    private _readSoftWrapPref(): boolean {
        try {
            return localStorage.getItem("options.code.softWrap") === "true";
        } catch {
            return false;
        }
    }

    private _writeSoftWrapPref(v: boolean): void {
        try { localStorage.setItem("options.code.softWrap", v ? "true" : "false"); }
        catch { /* ignore */ }
    }

    // ── Line editing (ssh-path, or a promoted repo) ──────────────────────────────────────────

    onEditLine(lineIndex: number, content: string): void {
        if (!this.canEditLines) return;
        if (this.state.editingLineIndex === lineIndex) return;
        this.state.editingLineIndex = lineIndex;
        this.state.editLineValue = content;
        setTimeout(() => {
            const el = document.getElementById(`code-line-input-${lineIndex}`);
            if (!(el instanceof HTMLTextAreaElement)) return;
            this.fitLineEditor(el);
            el.focus();
            el.setSelectionRange(content.length, content.length);
        }, 40);
    }

    /**
     * Grows the line editor to the height of its wrapped text, so the
     * whole line stays visible while it is edited.
     */
    fitLineEditor(el: EventTarget | null): void {
        if (!(el instanceof HTMLTextAreaElement)) return;
        el.style.height = "auto";
        el.style.height = `${el.scrollHeight}px`;
    }

    /**
     * Enter saves and Escape cancels. The editor holds one line, so Enter,
     * with or without Shift, never inserts a newline into it.
     */
    onEditKeyDown(e: KeyboardEvent, lineIndex: number): void {
        if (e.key === "Enter") {
            e.preventDefault();
            this.onSaveLine(lineIndex);
        }
        if (e.key === "Escape") this.onCancelEdit();
    }

    async onSaveLine(lineIndex: number): Promise<void> {
        if (this.state.editSaving) return;
        const overSsh = this.state.mode === "ssh-path";
        if (overSsh ? !this._codeService : !this.state.isEditable) return;
        this.state.editSaving = true;
        this.state.error = "";
        // A pasted newline would split the line into several.
        const value = singleLine(this.state.editLineValue);
        try {
            if (overSsh) {
                await this._codeService!.writeLine(
                    this.state.currentFilePath,
                    lineIndex + 1,
                    value,
                );
            } else {
                // Re-read so the line lands on the file as stored (CRLF,
                // trailing newline), then write the whole file back.
                const svc = this._editableSvc();
                const path = this.state.currentFilePath;
                const content = await svc.readFile(path);
                await svc.writeFile(path, replaceLine(content, lineIndex, value));
            }
            this.state.fileLines[lineIndex] = value;
            // The whole file again: the edited line may open or close a
            // comment that spans the lines after it.
            if (this.state.fileHighlightedLines.length > 0) {
                this.state.fileHighlightedLines = highlightLines(
                    this.state.fileLines, this.state.fileLang,
                ).map((h) => markup(h));
            }
            this.state.editingLineIndex = -1;
            this.state.fileMarkdownHtml = null;
        } catch (err: unknown) {
            this.state.error = err instanceof Error ? err.message : this.t("message.save_failed");
        } finally {
            this.state.editSaving = false;
        }
    }

    onCancelEdit(): void {
        this.state.editingLineIndex = -1;
        this.state.editLineValue = "";
    }

    // ── Note from line ────────────────────────────────────────────────────────

    async onAddNoteFromLine(lineIndex: number, lineContent: string): Promise<void> {
        const fileName = this.state.currentFileName;
        const lineNum = lineIndex + 1;
        const note: Note = {
            id: crypto.randomUUID(),
            title: `${fileName}:${lineNum}`,
            done: false,
            archived: false,
            pinned: false,
            tags: ["code"],
            entries: [{
                id: crypto.randomUUID(),
                type: "text",
                params: {
                    text: lineContent.trim() || `${fileName}:${lineNum}`,
                    readonly: false,
                },
            }],
        };
        await this.noteService.crud.add(note);
        this.navigate(`/note/${note.id}`);
    }

    // ── Git (ssh-path only) ───────────────────────────────────────────────────

    async onGitRefresh(): Promise<void> {
        if (!this._codeService) return;
        this.state.gitLoading = true;
        this.state.error = "";
        try {
            const repo = this.state.repoPath;
            const [status, log, branches, branch] = await Promise.all([
                this._codeService.gitStatus(repo),
                this._codeService.gitLog(repo),
                this._codeService.gitBranches(repo),
                this._codeService.gitCurrentBranch(repo),
            ]);
            this.state.gitStatus = status;
            this.state.gitLog = log;
            this.state.gitBranches = branches;
            this.state.currentBranch = branch;
        } catch (err: unknown) {
            this.state.error = err instanceof Error ? err.message : this.t("message.git_failed");
        } finally {
            this.state.gitLoading = false;
        }
    }

    async onGitCheckout(ref: string): Promise<void> {
        if (!this._codeService) return;
        this.state.gitLoading = true;
        this.state.gitOutput = "";
        this.state.error = "";
        try {
            const { output, exitCode } = await this._codeService.gitCheckout(this.state.repoPath, ref);
            this.state.gitOutput = output;
            if (exitCode === 0) {
                this.state.currentBranch = await this._codeService.gitCurrentBranch(this.state.repoPath);
                await this.onGitRefresh();
                if (this.state.currentFilePath) {
                    await this._loadFile(this.state.currentFilePath, this.state.currentFileName);
                }
            } else {
                this.state.error = this.t("message.checkout_failed_code", { code: exitCode });
            }
        } catch (err: unknown) {
            this.state.error = err instanceof Error ? err.message : this.t("message.checkout_failed");
        } finally {
            this.state.gitLoading = false;
        }
    }

    async onGitCommit(): Promise<void> {
        if (!this._codeService || !this.state.gitCommitMessage.trim()) return;
        this.state.gitLoading = true;
        this.state.gitOutput = "";
        this.state.error = "";
        try {
            const { output, exitCode } = await this._codeService.gitCommit(
                this.state.repoPath, this.state.gitCommitMessage.trim(),
            );
            this.state.gitOutput = output;
            if (exitCode === 0) {
                this.state.gitCommitMessage = "";
                await this.onGitRefresh();
            } else {
                this.state.error = this.t("message.commit_failed_code", { code: exitCode });
            }
        } catch (err: unknown) {
            this.state.error = err instanceof Error ? err.message : this.t("message.commit_failed");
        } finally {
            this.state.gitLoading = false;
        }
    }
}
