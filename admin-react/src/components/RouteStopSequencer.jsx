import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AppIcon, Button, StatusBadge } from './ui';

const CONTAINER_SCROLL_ZONE = 72; // px from top/bottom of stop list container
const VIEWPORT_SCROLL_ZONE = 60;  // px from top/bottom of browser viewport
const MAX_SCROLL_SPEED = 18;      // px per animation frame at the very edge
const MIN_SCROLL_SPEED = 2;       // px per animation frame when entering zone
const DRAG_ACTIVATION_PX = 4;     // pointer movement threshold before drag begins

function computeScrollStep(distanceFromEdge, zoneSize) {
  if (distanceFromEdge >= zoneSize) return 0;
  const ratio = Math.max(0, Math.min(1, (zoneSize - distanceFromEdge) / zoneSize));
  // Quadratic easing: slow & precise near the threshold, faster near the edge
  return Math.round(MIN_SCROLL_SPEED + ratio * ratio * (MAX_SCROLL_SPEED - MIN_SCROLL_SPEED));
}

function moveItem(list, fromIndex, toIndex) {
  if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0) return list;
  const next = list.slice();
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function RouteStopSequencer({
  stops,
  routeId,
  isActive = true,
  canManage = false,
  saveState = 'idle', // 'idle' | 'saving' | 'saved' | 'error'
  saveError = null,
  canUndo = false,
  onUndo,
  onReorder,
  onRetrySave,
  onRemoveStop,
  removingStop = false,
}) {
  const scrollContainerRef = useRef(null);
  const itemRefs = useRef(new Map());
  const stopsRef = useRef(stops);
  const dragStateRef = useRef(null);
  const rafIdRef = useRef(null);
  const lastPointerRef = useRef({ clientX: 0, clientY: 0 });
  const prevRouteIdRef = useRef(routeId);

  const [dragUI, setDragUI] = useState(null);
  // dragUI shape when active:
  // { stop, stopId, fromIndex, overIndex, pointerX, pointerY, grabOffsetY, left, width }

  useEffect(() => {
    stopsRef.current = stops;
  }, [stops]);

  const stopAutoScroll = useCallback(() => {
    if (rafIdRef.current != null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
  }, []);

  const cleanupListenersRef = useRef(null);

  const cancelDrag = useCallback(() => {
    stopAutoScroll();
    if (cleanupListenersRef.current) {
      cleanupListenersRef.current();
      cleanupListenersRef.current = null;
    }
    dragStateRef.current = null;
    setDragUI(null);
    document.body.classList.remove('select-none');
    document.body.style.cursor = '';
  }, [stopAutoScroll]);

  // Cancel any in-flight drag if route changes or component unmounts
  useEffect(() => {
    if (prevRouteIdRef.current !== routeId) {
      prevRouteIdRef.current = routeId;
      cancelDrag();
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = 0;
      }
    }
  }, [routeId, cancelDrag]);

  useEffect(() => {
    return () => {
      cancelDrag();
    };
  }, [cancelDrag]);

  // Compute target index from current pointer Y against rendered (non-dragged) item midpoints
  const computeTargetIndex = useCallback((clientY) => {
    const state = dragStateRef.current;
    if (!state) return 0;
    const currentStops = stopsRef.current;
    const otherStops = currentStops.filter((s) => s.id !== state.stopId);

    // Measure current vertical midpoints of each other stop in DOM order
    let targetIdx = otherStops.length;
    for (let i = 0; i < otherStops.length; i += 1) {
      const el = itemRefs.current.get(otherStops[i].id);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      if (clientY < midY) {
        targetIdx = i;
        break;
      }
    }
    return targetIdx;
  }, []);

  const updateOverIndex = useCallback((clientY) => {
    const state = dragStateRef.current;
    if (!state || !state.activated) return;
    const nextOver = computeTargetIndex(clientY);
    if (nextOver !== state.overIndex) {
      state.overIndex = nextOver;
    }
    setDragUI((prev) =>
      prev
        ? {
            ...prev,
            pointerY: clientY,
            overIndex: state.overIndex,
          }
        : null
    );
  }, [computeTargetIndex]);

  const startAutoScrollLoop = useCallback(() => {
    stopAutoScroll();
    const tick = () => {
      const state = dragStateRef.current;
      if (!state || !state.activated) {
        rafIdRef.current = null;
        return;
      }

      const { clientY } = lastPointerRef.current;
      const container = scrollContainerRef.current;
      let scrolled = false;

      // 1. Auto-scroll inside the stop list container
      if (container && container.scrollHeight > container.clientHeight + 2) {
        const rect = container.getBoundingClientRect();
        const distTop = clientY - rect.top;
        const distBottom = rect.bottom - clientY;

        if (distTop < CONTAINER_SCROLL_ZONE && container.scrollTop > 0) {
          const step = computeScrollStep(distTop, CONTAINER_SCROLL_ZONE);
          if (step > 0) {
            container.scrollTop = Math.max(0, container.scrollTop - step);
            scrolled = true;
          }
        } else if (
          distBottom < CONTAINER_SCROLL_ZONE &&
          container.scrollTop + container.clientHeight < container.scrollHeight
        ) {
          const step = computeScrollStep(distBottom, CONTAINER_SCROLL_ZONE);
          if (step > 0) {
            container.scrollTop = Math.min(
              container.scrollHeight - container.clientHeight,
              container.scrollTop + step
            );
            scrolled = true;
          }
        }
      }

      // 2. Also auto-scroll the browser viewport if dragging near window top/bottom edges
      if (!scrolled) {
        const vh = window.innerHeight;
        if (clientY < VIEWPORT_SCROLL_ZONE && window.scrollY > 0) {
          const step = computeScrollStep(clientY, VIEWPORT_SCROLL_ZONE);
          if (step > 0) {
            window.scrollBy(0, -step);
            scrolled = true;
          }
        } else if (
          vh - clientY < VIEWPORT_SCROLL_ZONE &&
          window.scrollY + vh < document.documentElement.scrollHeight
        ) {
          const step = computeScrollStep(vh - clientY, VIEWPORT_SCROLL_ZONE);
          if (step > 0) {
            window.scrollBy(0, step);
            scrolled = true;
          }
        }
      }

      if (scrolled) {
        updateOverIndex(clientY);
      }

      rafIdRef.current = requestAnimationFrame(tick);
    };

    rafIdRef.current = requestAnimationFrame(tick);
  }, [stopAutoScroll, updateOverIndex]);

  const handlePointerDown = useCallback(
    (e, stop, index) => {
      if (!canManage || !isActive || stops.length <= 1) return;
      // Only primary mouse button (or touch/pen)
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      const rowEl = itemRefs.current.get(stop.id);
      if (!rowEl) return;

      const rect = rowEl.getBoundingClientRect();
      const startX = e.clientX;
      const startY = e.clientY;
      const grabOffsetY = startY - rect.top;

      lastPointerRef.current = { clientX: startX, clientY: startY };

      const state = {
        stop,
        stopId: stop.id,
        fromIndex: index,
        overIndex: index,
        startX,
        startY,
        grabOffsetY,
        left: rect.left,
        width: rect.width,
        height: rect.height,
        activated: false,
      };
      dragStateRef.current = state;

      const onPointerMove = (moveEvent) => {
        const active = dragStateRef.current;
        if (!active) return;

        lastPointerRef.current = {
          clientX: moveEvent.clientX,
          clientY: moveEvent.clientY,
        };

        if (!active.activated) {
          const dy = Math.abs(moveEvent.clientY - active.startY);
          const dx = Math.abs(moveEvent.clientX - active.startX);
          if (dx < DRAG_ACTIVATION_PX && dy < DRAG_ACTIVATION_PX) {
            return;
          }
          active.activated = true;
          document.body.classList.add('select-none');
          document.body.style.cursor = 'grabbing';
          setDragUI({
            stop: active.stop,
            stopId: active.stopId,
            fromIndex: active.fromIndex,
            overIndex: active.overIndex,
            pointerY: moveEvent.clientY,
            grabOffsetY: active.grabOffsetY,
            left: active.left,
            width: active.width,
            height: active.height,
          });
          startAutoScrollLoop();
        }

        if (moveEvent.cancelable) {
          moveEvent.preventDefault();
        }
        updateOverIndex(moveEvent.clientY);
      };

      const finishDrag = () => {
        const active = dragStateRef.current;
        const wasActivated = active?.activated;
        const fromIdx = active?.fromIndex ?? -1;
        const overIdx = active?.overIndex ?? -1;

        cancelDrag();

        if (wasActivated && fromIdx !== -1 && overIdx !== -1 && fromIdx !== overIdx) {
          const nextList = moveItem(stopsRef.current, fromIdx, overIdx);
          onReorder?.(nextList.map((s) => s.id));
        }
      };

      const onPointerCancel = () => {
        cancelDrag();
      };

      const onKeyDown = (keyEvent) => {
        if (keyEvent.key === 'Escape') {
          keyEvent.preventDefault();
          cancelDrag();
        }
      };

      window.addEventListener('pointermove', onPointerMove, { passive: false });
      window.addEventListener('pointerup', finishDrag);
      window.addEventListener('pointercancel', onPointerCancel);
      window.addEventListener('keydown', onKeyDown);

      cleanupListenersRef.current = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', finishDrag);
        window.removeEventListener('pointercancel', onPointerCancel);
        window.removeEventListener('keydown', onKeyDown);
      };
    },
    [canManage, isActive, stops.length, startAutoScrollLoop, updateOverIndex, cancelDrag, onReorder]
  );

  // Keep refs map clean when stops change
  useLayoutEffect(() => {
    const validIds = new Set(stops.map((s) => s.id));
    for (const key of itemRefs.current.keys()) {
      if (!validIds.has(key)) {
        itemRefs.current.delete(key);
      }
    }
  }, [stops]);

  const setItemRef = useCallback((id, el) => {
    if (el) itemRefs.current.set(id, el);
    else itemRefs.current.delete(id);
  }, []);

  const handleMoveStep = useCallback(
    (index, delta) => {
      if (!canManage || !isActive) return;
      const nextIndex = index + delta;
      if (nextIndex < 0 || nextIndex >= stops.length) return;
      const nextList = moveItem(stops, index, nextIndex);
      onReorder?.(nextList.map((s) => s.id));
    },
    [canManage, isActive, stops, onReorder]
  );

  const handleHandleKeyDown = useCallback(
    (e, index) => {
      if (!canManage || !isActive) return;
      if (e.key === 'ArrowUp' && (e.altKey || e.metaKey || e.ctrlKey || document.activeElement === e.currentTarget)) {
        if (index > 0) {
          e.preventDefault();
          handleMoveStep(index, -1);
        }
      } else if (e.key === 'ArrowDown' && (e.altKey || e.metaKey || e.ctrlKey || document.activeElement === e.currentTarget)) {
        if (index < stops.length - 1) {
          e.preventDefault();
          handleMoveStep(index, 1);
        }
      }
    },
    [canManage, isActive, stops.length, handleMoveStep]
  );

  // Build live preview list during drag so cards shift and numbers preview instantly
  const displayStops = useMemo(() => {
    if (!dragUI) return stops;
    return moveItem(stops, dragUI.fromIndex, dragUI.overIndex);
  }, [stops, dragUI]);

  const isDragging = Boolean(dragUI);

  if (stops.length === 0) {
    return (
      <div className="py-12 text-center text-sm text-slate-500">
        No stops assigned to this route yet. Add vehicles from the Unassigned DCC Vehicles queue below.
      </div>
    );
  }

  const floatingTop = dragUI
    ? Math.max(8, Math.min(window.innerHeight - 84, dragUI.pointerY - dragUI.grabOffsetY))
    : 0;

  return (
    <div className="space-y-2.5">
      {/* Compact UX Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2 text-xs text-slate-500 min-w-0">
          {canManage && isActive && stops.length > 1 ? (
            <>
              <span className="inline-flex items-center gap-1 text-slate-600 font-medium">
                <AppIcon name="drag_indicator" size={14} className="text-slate-400" />
                Drag cards to reorder
              </span>
              <span className="text-slate-300 hidden sm:inline">•</span>
              <span className="hidden sm:inline text-slate-500">
                Hold near top/bottom edge to auto-scroll · Auto-saves on drop
              </span>
            </>
          ) : (
            <span>
              {stops.length} stop{stops.length === 1 ? '' : 's'} in sequence
            </span>
          )}
        </div>

        {/* Live Auto-Save Status Pill */}
        <div className="flex items-center gap-2 shrink-0 min-h-[24px]">
          {saveState === 'saving' ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 border border-blue-200 px-2.5 py-0.5 text-[11px] font-medium text-blue-700">
              <AppIcon name="progress_activity" size={12} className="animate-spin" />
              Saving sequence…
            </span>
          ) : saveState === 'saved' ? (
            <div className="inline-flex items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700">
                <AppIcon name="check" size={12} />
                Saved
              </span>
              {canUndo && onUndo ? (
                <button
                  type="button"
                  onClick={onUndo}
                  className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition-colors cursor-pointer"
                >
                  <AppIcon name="restart_alt" size={12} />
                  Undo
                </button>
              ) : null}
            </div>
          ) : saveState === 'error' ? (
            <div className="inline-flex items-center gap-1.5">
              <span
                className="inline-flex items-center gap-1 rounded-full bg-red-50 border border-red-200 px-2.5 py-0.5 text-[11px] font-medium text-red-700"
                title={saveError || 'Failed to save stop sequence'}
              >
                <AppIcon name="error" size={12} />
                Save failed
              </span>
              {onRetrySave ? (
                <button
                  type="button"
                  onClick={onRetrySave}
                  className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-red-700 hover:bg-red-50 transition-colors cursor-pointer"
                >
                  Retry
                </button>
              ) : null}
            </div>
          ) : isDragging ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-blue-600 text-white px-2.5 py-0.5 text-[11px] font-semibold">
              Moving #{dragUI.fromIndex + 1} → #{dragUI.overIndex + 1}
            </span>
          ) : null}
        </div>
      </div>

      {/* Scrollable Stop List Container (auto-scrolls smoothly on drag) */}
      <div
        ref={scrollContainerRef}
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--cwp-d-stop-gap)',
          maxHeight: 'var(--cwp-d-stop-list-max)',
        }}
        className={`overflow-y-auto overscroll-contain pr-1 pb-1 rounded-lg transition-colors ${
          isDragging ? 'ring-2 ring-blue-500/20 bg-slate-50/50 p-1 -m-1' : ''
        }`}
        aria-label="Route stops sequence list"
      >
        {displayStops.map((stop, idx) => {
          const isPlaceholder = dragUI && stop.id === dragUI.stopId;
          const originalIdx = dragUI ? stops.findIndex((s) => s.id === stop.id) : idx;
          const canDragThis = canManage && isActive && stops.length > 1;

          if (isPlaceholder) {
            return (
              <div
                key={stop.id}
                ref={(el) => setItemRef(stop.id, el)}
                style={{ height: dragUI.height }}
                className="flex items-center justify-between gap-2 rounded-lg border-2 border-dashed border-blue-400 bg-blue-50/70 px-2.5 py-1 transition-all duration-150 overflow-hidden"
                aria-hidden="true"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    style={{ width: 'var(--cwp-d-stop-badge)', height: 'var(--cwp-d-stop-badge)' }}
                    className="rounded-full bg-blue-600 text-white font-bold text-[11px] flex items-center justify-center shrink-0 tabular-nums shadow-sm"
                  >
                    {idx + 1}
                  </span>
                  <div className="min-w-0">
                    <p style={{ fontSize: 'var(--cwp-d-stop-title)' }} className="font-semibold text-blue-700 truncate leading-tight">
                      Drop here · {stop.registration_no || 'Vehicle'}
                    </p>
                    <p style={{ fontSize: 'var(--cwp-d-stop-meta)' }} className="text-blue-600/80 truncate leading-tight">
                      Stop #{dragUI.fromIndex + 1} → Stop #{idx + 1}
                    </p>
                  </div>
                </div>
                <span className="text-[10px] font-semibold uppercase tracking-wide text-blue-600/80 shrink-0 hidden sm:inline">
                  Release to save
                </span>
              </div>
            );
          }

          return (
            <div
              key={stop.id}
              ref={(el) => setItemRef(stop.id, el)}
              style={{
                paddingTop: 'var(--cwp-d-stop-py)',
                paddingBottom: 'var(--cwp-d-stop-py)',
                paddingLeft: 'var(--cwp-d-stop-pl)',
                paddingRight: 'var(--cwp-d-stop-pr)',
              }}
              className={`group flex items-center justify-between gap-1.5 rounded-lg border border-slate-200 bg-white transition-all duration-150 ${
                canDragThis ? 'hover:border-blue-300 hover:shadow-sm' : ''
              } ${isDragging && originalIdx !== idx ? 'border-slate-300 bg-slate-50/60' : ''}`}
            >
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                {/* Tactile Drag Handle */}
                {canManage ? (
                  <button
                    type="button"
                    disabled={!canDragThis}
                    onPointerDown={(e) => handlePointerDown(e, stop, idx)}
                    onKeyDown={(e) => handleHandleKeyDown(e, idx)}
                    title={
                      canDragThis
                        ? 'Drag to reorder (or press Arrow Up / Down)'
                        : isActive
                        ? 'Add more stops to reorder'
                        : 'Activate route to reorder stops'
                    }
                    aria-label={`Reorder ${stop.registration_no || 'vehicle'} (stop ${idx + 1}). Drag or use Arrow keys.`}
                    style={{ minHeight: 'var(--cwp-d-stop-handle-h)' }}
                    className={`flex items-center justify-center w-10 md:w-6 self-stretch min-h-[44px] md:min-h-0 rounded shrink-0 touch-none transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                      canDragThis
                        ? 'text-slate-300 group-hover:text-slate-500 hover:text-blue-600 hover:bg-blue-50 cursor-grab active:cursor-grabbing'
                        : 'text-slate-200 cursor-not-allowed'
                    }`}
                  >
                    <AppIcon name="drag_indicator" size={16} />
                  </button>
                ) : null}

                {/* Sequence Number Badge */}
                <span
                  style={{ width: 'var(--cwp-d-stop-badge)', height: 'var(--cwp-d-stop-badge)' }}
                  className={`rounded-full font-bold text-[11px] flex items-center justify-center shrink-0 tabular-nums transition-colors ${
                    isDragging && originalIdx !== idx
                      ? 'bg-blue-100 text-blue-800'
                      : 'bg-blue-50 text-blue-700'
                  }`}
                >
                  {idx + 1}
                </span>

                {/* Vehicle & Customer Info */}
                <div className="min-w-0 flex-1 ml-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap leading-tight">
                    <p style={{ fontSize: 'var(--cwp-d-stop-title)' }} className="font-semibold text-slate-900 leading-tight">
                      {stop.registration_no || 'Vehicle'}
                    </p>
                    {stop.car_model ? (
                      <span style={{ fontSize: 'var(--cwp-d-stop-meta)' }} className="text-slate-500 leading-tight">
                        {stop.car_model}
                        {stop.car_color ? ` · ${stop.car_color}` : ''}
                      </span>
                    ) : null}
                    {stop.package_name ? (
                      <StatusBadge label={stop.package_name} tone="info" />
                    ) : null}
                  </div>
                  <p style={{ fontSize: 'var(--cwp-d-stop-meta)' }} className="text-slate-600 truncate leading-tight mt-0.5">
                    {stop.customer_name || 'Customer'} ({stop.customer_phone || '—'}) ·{' '}
                    {stop.address_text || stop.location_label || 'No address'}
                  </p>
                </div>
              </div>

              {/* Action Buttons (44x44px touch targets on mobile, subtle nudge on desktop hover) */}
              {canManage ? (
                <div className="flex items-center gap-1 md:gap-0.5 shrink-0">
                  <Button
                    size="xs"
                    variant="ghost"
                    icon="arrow_upward"
                    aria-label="Move stop up"
                    title="Move stop up one position"
                    disabled={idx === 0 || !isActive}
                    onClick={() => handleMoveStep(idx, -1)}
                    className="opacity-100 md:opacity-70 md:group-hover:opacity-100 !px-1 min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0"
                  />
                  <Button
                    size="xs"
                    variant="ghost"
                    icon="arrow_downward"
                    aria-label="Move stop down"
                    title="Move stop down one position"
                    disabled={idx === stops.length - 1 || !isActive}
                    onClick={() => handleMoveStep(idx, 1)}
                    className="opacity-100 md:opacity-70 md:group-hover:opacity-100 !px-1 min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0"
                  />
                  <Button
                    size="xs"
                    variant="ghost"
                    icon="delete_outline"
                    aria-label="Remove stop"
                    title="Remove stop from route"
                    disabled={removingStop}
                    onClick={() => onRemoveStop?.(stop)}
                    className="opacity-100 md:opacity-70 md:group-hover:opacity-100 hover:!text-red-600 !px-1 min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0"
                  />
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {/* Floating Drag Overlay rendered in portal so it floats cleanly above all overflow containers */}
      {dragUI
        ? createPortal(
            <div
              style={{
                position: 'fixed',
                top: floatingTop,
                left: dragUI.left,
                width: dragUI.width,
                zIndex: 9999,
                pointerEvents: 'none',
              }}
              className="flex items-center justify-between gap-2 rounded-xl border-2 border-blue-500 bg-white pr-3.5 pl-2 py-2.5 shadow-2xl shadow-slate-900/20 scale-[1.015] opacity-[0.98]"
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <span className="flex items-center justify-center w-8 min-h-[40px] rounded-lg text-blue-600 shrink-0">
                  <AppIcon name="drag_indicator" size={18} />
                </span>
                <span className="w-7 h-7 rounded-full bg-blue-600 text-white font-bold text-xs flex items-center justify-center shrink-0 tabular-nums">
                  {dragUI.overIndex + 1}
                </span>
                <div className="min-w-0 flex-1 ml-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="font-semibold text-sm text-slate-900">
                      {dragUI.stop.registration_no || 'Vehicle'}
                    </p>
                    {dragUI.stop.package_name ? (
                      <StatusBadge label={dragUI.stop.package_name} tone="info" />
                    ) : null}
                  </div>
                  <p className="text-xs text-slate-600 truncate mt-0.5">
                    {dragUI.stop.customer_name || 'Customer'} ({dragUI.stop.customer_phone || '—'}) ·{' '}
                    {dragUI.stop.address_text || dragUI.stop.location_label || 'No address'}
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center rounded-full bg-blue-50 border border-blue-200 text-blue-700 px-2.5 py-0.5 text-[11px] font-semibold shrink-0 tabular-nums">
                {dragUI.fromIndex === dragUI.overIndex
                  ? `#${dragUI.fromIndex + 1}`
                  : `#${dragUI.fromIndex + 1} → #${dragUI.overIndex + 1}`}
              </span>
            </div>,
            document.body
          )
        : null}
    </div>
  );
}
