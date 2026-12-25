// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Delegate so controls created after startup use the same wheel behavior.
let wheelGesture;
export function rangeWheel(event) {
    const slider = event.target;
    if (slider !== document.activeElement || !slider.matches('input[type="range"]:enabled') ||
        event.defaultPrevented || !event.cancelable || event.ctrlKey || event.metaKey ||
        event.shiftKey || event.altKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;

    const direction = Math.sign(-event.deltaY);
    const value = slider.valueAsNumber;
    const min = Number(slider.min || 0);
    const max = Number(slider.max || 100);
    if (direction > 0 ? value >= max : value <= min) return;

    event.preventDefault();
    event.stopPropagation();
    if (!wheelGesture || wheelGesture.slider !== slider || wheelGesture.direction !== direction ||
        wheelGesture.mode !== event.deltaMode || event.timeStamp - wheelGesture.time > 180) {
        wheelGesture = { slider, direction, mode: event.deltaMode, amount: 0 };
    }
    wheelGesture.time = event.timeStamp;
    wheelGesture.amount += Math.abs(event.deltaY);
    if (wheelGesture.amount < (event.deltaMode === 0 ? 40 : 1)) return;
    wheelGesture.amount = 0;
    if (slider.step === 'any') slider.valueAsNumber = value + direction * (max - min) / 100;
    else if (direction > 0) slider.stepUp();
    else slider.stepDown();
    if (slider.valueAsNumber !== value) {
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        slider.dispatchEvent(new Event('change', { bubbles: true }));
    }
}
