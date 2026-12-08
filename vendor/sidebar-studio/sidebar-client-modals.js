// Modal & export UI builders (Chat Policy, Rename, Delete Session/Folder/Spark, Export Markdown) for Ch3 Sidebar Studio
(function (root) {
  'use strict';
  function createModals(deps) {
    const {
      T, el, clearNode, makeMonoSvg, openModal, callDaemonRpc, showToast,
      DEFAULT_CHAT_POLICY, navigateHostRoute, getEffectiveChatPolicy, getHostLsClient,
      getHost, getHostCapabilities, getActiveModal, refreshHostCapabilities,
      scheduleCatalogSync, syncChatComposerChrome,
    } = deps;
    function openChatPolicyModal(initialTab) {
      const initPolicy = getEffectiveChatPolicy();
      const draft = {
        pure: {
          instructionsEnabled: false,
          instructions: '',
          ...initPolicy.pure,
          allowedPlugins: (initPolicy.pure?.allowedPlugins || []).slice(),
          allowedMcps: (initPolicy.pure?.allowedMcps || []).slice(),
        },
        spark: {
          instructionsEnabled: false,
          instructions: '',
          ...initPolicy.spark,
          allowedPlugins: (initPolicy.spark?.allowedPlugins || []).slice(),
          allowedMcps: (initPolicy.spark?.allowedMcps || []).slice(),
        },
        showTelemetryAboveComposer: initPolicy.showTelemetryAboveComposer,
        showStarterChips: initPolicy.showStarterChips,
      };
      let activeTab = initialTab === 'spark' ? 'spark' : 'pure';
      let catalogLoading = !getHostCapabilities().loaded;

      const makeSwitchRow = (label, desc, checked, onToggle, tags, disabled) => {
        const row = el('div', 'ag-prism-switch-row');
        if (disabled) row.setAttribute('data-disabled', '1');
        const meta = el('div', 'ag-prism-switch-meta');
        const lblRow = el('div', 'ag-prism-switch-label');
        lblRow.appendChild(el('span', '', label));
        if (Array.isArray(tags)) {
          for (let i = 0; i < tags.length; i++) {
            const tg = tags[i];
            const pill = el('span', 'ag-prism-policy-tag', tg.text);
            if (tg.tone) pill.setAttribute('data-tone', tg.tone);
            lblRow.appendChild(pill);
          }
        }
        meta.appendChild(lblRow);
        if (desc) meta.appendChild(el('div', 'ag-prism-switch-desc', desc));
        const sw = el('span', 'ag-prism-switch');
        sw.setAttribute('data-checked', checked ? '1' : '0');
        row.appendChild(meta);
        row.appendChild(sw);
        row.addEventListener('click', () => {
          if (disabled) return;
          checked = !checked;
          sw.setAttribute('data-checked', checked ? '1' : '0');
          onToggle(checked);
        });
        return row;
      };

      const toggleInList = (list, value, enable) => {
        const lk = value.toLowerCase();
        const next = list.filter((x) => x.toLowerCase() !== lk);
        if (enable) next.push(value);
        return next;
      };

      openModal((box, close) => {
        box.classList.add('ag-prism-modal-wide');
        const head = el('div', 'ag-prism-modal-head');
        const headText = el('div', '');
        const titleWrap = el('div', 'ag-prism-switch-label');
        titleWrap.appendChild(el('h3', 'ag-prism-modal-title', T('polTitle')));
        titleWrap.appendChild(el('span', 'ag-prism-sb-beta-pill', 'Beta'));
        headText.appendChild(titleWrap);
        headText.appendChild(el('p', 'ag-prism-modal-sub', T('polSub')));
        const closeBtn = el('button', 'ag-prism-sb-icon-btn');
        closeBtn.type = 'button';
        closeBtn.title = T('close');
        closeBtn.appendChild(makeMonoSvg('x', 14));
        closeBtn.addEventListener('click', () => close());
        head.appendChild(headText);
        head.appendChild(closeBtn);
        box.appendChild(head);

        const tabs = el('div', 'ag-prism-policy-tabs');
        const pureTabBtn = el('button', 'ag-prism-policy-tab', T('polTabPure'));
        pureTabBtn.type = 'button';
        const sparkTabBtn = el('button', 'ag-prism-policy-tab', T('polTabSpark'));
        sparkTabBtn.type = 'button';
        tabs.appendChild(pureTabBtn);
        tabs.appendChild(sparkTabBtn);
        box.appendChild(tabs);

        const scrollBody = el('div', 'ag-prism-policy-scroll');
        box.appendChild(scrollBody);
        const secPlugins = el('div', 'ag-prism-policy-sec');
        const secMcp = el('div', 'ag-prism-policy-sec');
        const isCurrentModal = () => {
          const curModal = getActiveModal();
          return Boolean(curModal && (curModal === box || box.parentElement === curModal));
        };

        const renderBody = () => {
          pureTabBtn.setAttribute('data-active', activeTab === 'pure' ? '1' : '0');
          sparkTabBtn.setAttribute('data-active', activeTab === 'spark' ? '1' : '0');
          clearNode(scrollBody);

          const isSpark = activeTab === 'spark';
          const cur = isSpark ? draft.spark : draft.pure;
          const zeroLocked = !isSpark && cur.zeroTools;

          const secCore = el('div', 'ag-prism-policy-sec');
          secCore.appendChild(
            el('div', 'ag-prism-policy-sec-title', isSpark ? T('polSecSpark') : T('polSecPure'))
          );

          if (!isSpark) {
            secCore.appendChild(
              makeSwitchRow(
                T('polWebLbl'),
                T('polWebDescPure'),
                cur.webSearch,
                (v) => { cur.webSearch = v; renderBody(); },
                null,
                zeroLocked
              )
            );
            secCore.appendChild(
              makeSwitchRow(
                T('polImgLbl'),
                T('polImgDescPure'),
                cur.imageAndFiles,
                (v) => { cur.imageAndFiles = v; renderBody(); },
                null,
                zeroLocked
              )
            );
            secCore.appendChild(
              makeSwitchRow(
                T('polRulesLbl'),
                T('polRulesDescPure'),
                cur.keepUserRules,
                (v) => { cur.keepUserRules = v; renderBody(); }
              )
            );
            secCore.appendChild(
              makeSwitchRow(
                T('polZeroLbl'),
                T('polZeroDesc'),
                cur.zeroTools,
                (v) => { cur.zeroTools = v; renderBody(); }
              )
            );
          } else {
            secCore.appendChild(
              makeSwitchRow(
                T('polFileLbl'),
                T('polFileDesc'),
                cur.fileAccess,
                (v) => { cur.fileAccess = v; renderBody(); }
              )
            );
            secCore.appendChild(
              makeSwitchRow(
                T('polSchedLbl'),
                T('polSchedDesc'),
                cur.schedule,
                (v) => { cur.schedule = v; renderBody(); }
              )
            );
            secCore.appendChild(
              makeSwitchRow(
                T('polWebLbl'),
                T('polWebDescSpark'),
                cur.webSearch,
                (v) => { cur.webSearch = v; renderBody(); }
              )
            );
            secCore.appendChild(
              makeSwitchRow(
                T('polImgLbl'),
                T('polImgDescSpark'),
                cur.imageAndFiles,
                (v) => { cur.imageAndFiles = v; renderBody(); }
              )
            );
            secCore.appendChild(
              makeSwitchRow(
                T('polRulesLbl'),
                T('polRulesDescSpark'),
                cur.keepUserRules,
                (v) => { cur.keepUserRules = v; renderBody(); }
              )
            );
            secCore.appendChild(
              makeSwitchRow(
                T('polSandLbl'),
                T('polSandDesc'),
                cur.sandbox,
                (v) => { cur.sandbox = v; renderBody(); }
              )
            );
          }
          scrollBody.appendChild(secCore);

          const secInstr = el('div', 'ag-prism-policy-sec');
          const instrTitle = T('polInstrTitle');
          const instrHead = el('div', 'ag-prism-policy-sec-title', instrTitle);
          const instrCount = el('span', 'ag-prism-policy-sec-cnt');
          instrHead.appendChild(instrCount);
          const instrInput = el('textarea', 'ag-prism-modal-input');
          instrInput.rows = 4;
          instrInput.maxLength = 8000;
          instrInput.placeholder = T('polInstrPh');
          instrInput.setAttribute('aria-label', instrTitle);
          instrInput.value = cur.instructions || '';
          const syncCount = () => { instrCount.textContent = `${instrInput.value.length} / 8000`; };
          const syncEnabled = (enabled) => {
            instrInput.disabled = !enabled;
            if (enabled) instrInput.classList.remove('ag-prism-policy-instr-off');
            else instrInput.classList.add('ag-prism-policy-instr-off');
          };
          syncCount();
          syncEnabled(Boolean(cur.instructionsEnabled));
          instrInput.addEventListener('input', () => { cur.instructions = instrInput.value; syncCount(); });
          secInstr.appendChild(instrHead);
          secInstr.appendChild(makeSwitchRow(T('polInstrEnable'), '', Boolean(cur.instructionsEnabled), (enabled) => {
            cur.instructionsEnabled = enabled;
            syncEnabled(enabled);
          }));
          secInstr.appendChild(instrInput);
          scrollBody.appendChild(secInstr);
          scrollBody.appendChild(secPlugins);
          scrollBody.appendChild(secMcp);

          const secUi = el('div', 'ag-prism-policy-sec');
          secUi.appendChild(el('div', 'ag-prism-policy-sec-title', T('polUiSec')));
          secUi.appendChild(
            makeSwitchRow(
              T('polTelLbl'),
              T('polTelDesc'),
              draft.showTelemetryAboveComposer,
              (v) => { draft.showTelemetryAboveComposer = v; renderBody(); }
            )
          );
          secUi.appendChild(
            makeSwitchRow(
              T('polChipsLbl'),
              T('polChipsDesc'),
              draft.showStarterChips,
              (v) => { draft.showStarterChips = v; renderBody(); }
            )
          );
          scrollBody.appendChild(secUi);
          renderCatalog();
        };

        const renderCatalog = () => {
          const cur = draft[activeTab];
          const zeroLocked = activeTab === 'pure' && cur.zeroTools;
          clearNode(secPlugins);
          clearNode(secMcp);
          const pHead = el('div', 'ag-prism-policy-sec-title');
          pHead.appendChild(el('span', '', T('polPluginsHdr')));
          pHead.appendChild(
            el('span', 'ag-prism-policy-sec-cnt', T('polEnabledCnt', cur.allowedPlugins.length, getHostCapabilities().plugins.length))
          );
          secPlugins.appendChild(pHead);
          if (catalogLoading) {
            secPlugins.appendChild(el('div', 'ag-prism-policy-empty', T('polPluginsLoading')));
          } else if (getHostCapabilities().plugins.length === 0) {
            secPlugins.appendChild(el('div', 'ag-prism-policy-empty', T('polPluginsEmpty')));
          } else {
            const pSet = new Set(cur.allowedPlugins.map((x) => x.toLowerCase()));
            for (let i = 0; i < getHostCapabilities().plugins.length; i++) {
              const p = getHostCapabilities().plugins[i];
              const tags = [];
              if (p.isBuiltin) tags.push({ text: T('tagBuiltin') });
              if (p.disabled) tags.push({ text: T('tagDisabled') });
              if (p.hasRules) tags.push({ text: T('tagRules') });
              if (p.hasSkills) tags.push({ text: T('tagSkills') });
              if (p.hasMcp) tags.push({ text: T('tagHasTools') });
              if (p.hasHooks) tags.push({ text: T('tagHooksBlocked'), tone: 'warn' });
              secPlugins.appendChild(
                makeSwitchRow(
                  p.displayName,
                  p.description ? p.description.slice(0, 72) : p.name,
                  pSet.has(p.name.toLowerCase()),
                  (v) => {
                    cur.allowedPlugins = toggleInList(cur.allowedPlugins, p.name, v);
                    renderCatalog();
                  },
                  tags,
                  zeroLocked || p.disabled
                )
              );
            }
          }
          const mHead = el('div', 'ag-prism-policy-sec-title');
          mHead.appendChild(el('span', '', T('polMcpHdr')));
          mHead.appendChild(
            el('span', 'ag-prism-policy-sec-cnt', T('polEnabledCnt', cur.allowedMcps.length, getHostCapabilities().mcps.length))
          );
          secMcp.appendChild(mHead);
          if (catalogLoading) {
            secMcp.appendChild(el('div', 'ag-prism-policy-empty', T('polMcpLoading')));
          } else if (getHostCapabilities().mcps.length === 0) {
            secMcp.appendChild(el('div', 'ag-prism-policy-empty', T('polMcpEmpty')));
          } else {
            const mSet = new Set(cur.allowedMcps.map((x) => x.toLowerCase()));
            for (let i = 0; i < getHostCapabilities().mcps.length; i++) {
              const m = getHostCapabilities().mcps[i];
              const tags = [{ text: T('mcpToolCnt', m.toolCount) }];
              if (m.pluginName) tags.push({ text: m.pluginName });
              secMcp.appendChild(
                makeSwitchRow(
                  m.serverName,
                  m.status === 2 ? T('mcpReadyDesc') : T('mcpOnDemandDesc'),
                  mSet.has(m.serverName.toLowerCase()),
                  (v) => {
                    cur.allowedMcps = toggleInList(cur.allowedMcps, m.serverName, v);
                    renderCatalog();
                  },
                  tags,
                  zeroLocked
                )
              );
            }
          }
        };

        pureTabBtn.addEventListener('click', () => { activeTab = 'pure'; renderBody(); });
        sparkTabBtn.addEventListener('click', () => { activeTab = 'spark'; renderBody(); });

        const foot = el('div', 'ag-prism-modal-actions-row');
        const resetBtn = el('button', 'ag-prism-modal-btn', T('resetDefault'));
        resetBtn.type = 'button';
        resetBtn.setAttribute('data-variant', 'ghost');
        resetBtn.addEventListener('click', () => {
          draft.pure = { ...DEFAULT_CHAT_POLICY.pure, allowedPlugins: [], allowedMcps: [] };
          draft.spark = { ...DEFAULT_CHAT_POLICY.spark, allowedPlugins: [], allowedMcps: [] };
          draft.showTelemetryAboveComposer = true;
          draft.showStarterChips = true;
          renderBody();
        });
        const cancelBtn = el('button', 'ag-prism-modal-btn', T('cancel'));
        cancelBtn.type = 'button';
        cancelBtn.setAttribute('data-variant', 'ghost');
        cancelBtn.addEventListener('click', () => close());
        const saveBtn = el('button', 'ag-prism-modal-btn', T('saveAndApply'));
        saveBtn.type = 'button';
        saveBtn.setAttribute('data-variant', 'primary');
        saveBtn.addEventListener('click', async () => {
          saveBtn.disabled = true;
          try {
            const r = await callDaemonRpc('set-prefs', { patch: { chatPolicy: draft } });
            if (!r?.ok || !isCurrentModal()) return;
            close();
            syncChatComposerChrome(false);
            showToast(T('savedToast'));
          } catch {
            // Keep the draft available after a transport failure.
          } finally {
            saveBtn.disabled = false;
          }
        });
        foot.appendChild(resetBtn);
        foot.appendChild(cancelBtn);
        foot.appendChild(saveBtn);
        box.appendChild(foot);

        renderBody();
        void refreshHostCapabilities(true).then(() => {
          catalogLoading = false;
          if (isCurrentModal()) renderCatalog();
        });
      });
    }

    function openRenameModal(titleText, initialValue, placeholder, onSubmit) {
      openModal((box, close) => {
        box.appendChild(el('h3', 'ag-prism-modal-title', titleText));
        const inp = el('input', 'ag-prism-modal-input');
        inp.type = 'text';
        inp.value = initialValue || '';
        inp.placeholder = placeholder || T('renamePhDef');
        box.appendChild(inp);
        const submit = () => {
          const v = inp.value.trim();
          if (!v) return;
          close();
          onSubmit(v);
        };
        inp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { e.preventDefault(); submit(); }
          else if (e.key === 'Escape') { e.preventDefault(); close(); }
        });
        const row = el('div', 'ag-prism-modal-actions-row');
        const cancelBtn = el('button', 'ag-prism-modal-btn', T('cancel'));
        cancelBtn.type = 'button';
        cancelBtn.setAttribute('data-variant', 'ghost');
        cancelBtn.addEventListener('click', () => close());
        const okBtn = el('button', 'ag-prism-modal-btn', T('save'));
        okBtn.type = 'button';
        okBtn.setAttribute('data-variant', 'primary');
        okBtn.addEventListener('click', submit);
        row.appendChild(cancelBtn);
        row.appendChild(okBtn);
        box.appendChild(row);
        setTimeout(() => {
          try { inp.focus(); inp.select(); } catch {}
        }, 20);
      });
    }

    function buildModalBtn(label, { variant = '', icon = '', onClick } = {}) {
      const btn = icon ? el('button', 'ag-prism-modal-btn') : el('button', 'ag-prism-modal-btn', label);
      btn.type = 'button';
      if (variant) btn.setAttribute('data-variant', variant);
      if (icon) {
        btn.appendChild(makeMonoSvg(icon, 13.5));
        btn.appendChild(el('span', '', label));
      }
      if (typeof onClick === 'function') btn.addEventListener('click', onClick);
      return btn;
    }

    function openDeleteSessionModal(item) {
      openModal((box, close) => {
        box.appendChild(el('h3', 'ag-prism-modal-title', T('delChatTitle')));
        box.appendChild(
          el('p', 'ag-prism-modal-body', T('delChatBody', item.title || item.cascadeId))
        );
        const actions = el('div', 'ag-prism-modal-actions');
        if (!item.archived) {
          actions.appendChild(
            buildModalBtn(T('switchToArchive'), {
              variant: 'primary',
              icon: 'archive',
              onClick: async () => {
                close();
                const r = await callDaemonRpc('archive-chat-session', { cascadeId: item.cascadeId, archived: true });
                if (r && r.ok) {
                  if (r.result?.navigatedFallback) navigateHostRoute('/');
                  showToast(T('archivedToast'));
                }
              },
            })
          );
        }
        actions.appendChild(
          buildModalBtn(T('delChatConfirm'), {
            variant: 'danger',
            icon: 'trash',
            onClick: async () => {
              close();
              const r = await callDaemonRpc('delete-chat-session', { cascadeId: item.cascadeId });
              if (r && r.ok) {
                if (r.result?.navigatedFallback) navigateHostRoute('/');
                showToast(T('delChatToast'));
                scheduleCatalogSync();
              }
            },
          })
        );
        actions.appendChild(buildModalBtn(T('cancel'), { variant: 'ghost', onClick: () => close() }));
        box.appendChild(actions);
      });
    }

    function openDeleteFolderModal(folder) {
      const count = Array.isArray(folder.items) ? folder.items.length : 0;
      const runDelete = async (childAction) => {
        const r = await callDaemonRpc('delete-knowledge-folder', { folderId: folder.id, childAction });
        if (r && r.ok) {
          if (r.result?.navigatedFallback) navigateHostRoute('/');
          showToast(
            childAction === 'delete'
              ? T('delFolderToastDel', count)
              : childAction === 'archive'
              ? T('delFolderToastArch', count)
              : T('delFolderToast')
          );
          scheduleCatalogSync();
        }
      };
      openModal((box, close) => {
        box.appendChild(el('h3', 'ag-prism-modal-title', T('delFolderTitle', folder.name)));
        if (count === 0) {
          box.appendChild(el('p', 'ag-prism-modal-body', T('delFolderEmpty')));
          const row = el('div', 'ag-prism-modal-actions-row');
          row.appendChild(buildModalBtn(T('cancel'), { variant: 'ghost', onClick: () => close() }));
          row.appendChild(
            buildModalBtn(T('delFolderBtn'), {
              variant: 'danger',
              onClick: () => {
                close();
                void runDelete('move-to-root');
              },
            })
          );
          box.appendChild(row);
          return;
        }
        box.appendChild(el('p', 'ag-prism-modal-body', T('delFolderHas', count)));
        const actions = el('div', 'ag-prism-modal-actions');
        actions.appendChild(
          buildModalBtn(T('delFolderOnly', count), {
            variant: 'primary',
            icon: 'folderMove',
            onClick: () => {
              close();
              void runDelete('move-to-root');
            },
          })
        );
        actions.appendChild(
          buildModalBtn(T('delFolderArchAll', count), {
            icon: 'archive',
            onClick: () => {
              close();
              void runDelete('archive');
            },
          })
        );
        actions.appendChild(
          buildModalBtn(T('delFolderDelAll', count), {
            variant: 'danger',
            icon: 'trash',
            onClick: () => {
              close();
              void runDelete('delete');
            },
          })
        );
        actions.appendChild(buildModalBtn(T('cancel'), { variant: 'ghost', onClick: () => close() }));
        box.appendChild(actions);
      });
    }

    function openDeleteSparkModal(project) {
      const count = Array.isArray(project.items) ? project.items.length : 0;
      const runUnlink = async (childAction) => {
        const r = await callDaemonRpc('unlink-spark-project', { sparkProjectId: project.id, childAction });
        if (r && r.ok) {
          if (r.result?.navigatedFallback) navigateHostRoute('/');
          showToast(
            childAction === 'delete'
              ? T('delWsToastDel', count)
              : childAction === 'archive'
              ? T('delWsToastArch', count)
              : T('delWsToast')
          );
          scheduleCatalogSync();
        }
      };
      openModal((box, close) => {
        box.appendChild(el('h3', 'ag-prism-modal-title', T('delWsTitle', project.name)));
        if (count === 0) {
          box.appendChild(el('p', 'ag-prism-modal-body', T('delWsEmpty')));
          box.appendChild(el('div', 'ag-prism-modal-note', T('delWsNoteEmpty')));
          const row = el('div', 'ag-prism-modal-actions-row');
          row.appendChild(buildModalBtn(T('cancel'), { variant: 'ghost', onClick: () => close() }));
          row.appendChild(
            buildModalBtn(T('confirmRemove'), {
              variant: 'danger',
              onClick: () => {
                close();
                void runUnlink('unbind');
              },
            })
          );
          box.appendChild(row);
          return;
        }
        box.appendChild(el('p', 'ag-prism-modal-body', T('delWsHas', count)));
        box.appendChild(el('div', 'ag-prism-modal-note', T('delWsNoteHas')));
        const actions = el('div', 'ag-prism-modal-actions');
        actions.appendChild(
          buildModalBtn(T('delWsUnbind', count), {
            variant: 'primary',
            icon: 'folderMove',
            onClick: () => {
              close();
              void runUnlink('unbind');
            },
          })
        );
        actions.appendChild(
          buildModalBtn(T('delWsArchAll', count), {
            icon: 'archive',
            onClick: () => {
              close();
              void runUnlink('archive');
            },
          })
        );
        actions.appendChild(
          buildModalBtn(T('delWsDelAll', count), {
            variant: 'danger',
            icon: 'trash',
            onClick: () => {
              close();
              void runUnlink('delete');
            },
          })
        );
        actions.appendChild(buildModalBtn(T('cancel'), { variant: 'ghost', onClick: () => close() }));
        box.appendChild(actions);
      });
    }

    async function exportChatMarkdown(item) {
      const ls = getHostLsClient();
      const wrap = getHost().lsWrapper;
      try {
        let res = null;
        if (wrap && typeof wrap.convertTrajectoryToMarkdown === 'function') {
          res = await wrap.convertTrajectoryToMarkdown({ cascadeId: item.cascadeId });
        } else if (ls && typeof ls.convertTrajectoryToMarkdown === 'function') {
          res = await ls.convertTrajectoryToMarkdown({ cascadeId: item.cascadeId });
        }
        const md = typeof res === 'string' ? res : typeof res?.markdown === 'string' ? res.markdown : '';
        if (!md) {
          showToast(T('exportEmpty'));
          return;
        }
        if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(md).catch(() => {});
        }
        if (typeof Blob !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
          const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          const safeName = String(item.title || item.cascadeId).replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
          a.download = `${safeName}.md`;
          a.click();
          setTimeout(() => { try { URL.revokeObjectURL(url); } catch {} }, 1500);
        }
        showToast(T('exportOk'));
      } catch {
        showToast(T('exportFail'));
      }
    }

    return {
      openChatPolicyModal,
      openRenameModal,
      openDeleteSessionModal,
      openDeleteFolderModal,
      openDeleteSparkModal,
      exportChatMarkdown,
    };
  }
  const api = { createModals };
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root && typeof root === 'object') root.__agPrismSidebarModals = api;
  if (typeof globalThis === 'object' && globalThis) globalThis.__agPrismSidebarModals = api;
  if (typeof window === 'object' && window) window.__agPrismSidebarModals = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
