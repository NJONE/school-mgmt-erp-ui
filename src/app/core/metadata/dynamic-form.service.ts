import { Injectable, inject } from '@angular/core';
import { FormControl, FormGroup, Validators } from '@angular/forms';
import { FieldMetadata } from './metadata.models';

@Injectable({ providedIn: 'root' })
export class DynamicFormEngine {
  build(fields: FieldMetadata[], value: Record<string, unknown> = {}): FormGroup {
    const controls: Record<string, FormControl> = {};
    for (const field of fields.filter((item) => item.inForm !== false && !item.hidden)) {
      const validators = [];
      if (field.required) validators.push(Validators.required);
      if (field.minLength) validators.push(Validators.minLength(field.minLength));
      if (field.maxLength) validators.push(Validators.maxLength(field.maxLength));
      if (field.pattern) validators.push(Validators.pattern(field.pattern));
      if (field.type === 'email') validators.push(Validators.email);
      if (field.type === 'url') validators.push(Validators.pattern(/^https?:\/\/.+/i));
      if (field.type === 'number') validators.push(Validators.min(field.min ?? 0), Validators.max(field.max ?? Number.MAX_SAFE_INTEGER));
      const rawControlValue = value[field.key] ?? field.defaultValue ?? (field.type === 'multiselect' ? [] : '');
      const controlValue = this.normalizeControlValue(field, rawControlValue);
      controls[field.key] = field.readonly
        ? new FormControl({ value: controlValue, disabled: true })
        : new FormControl(controlValue, validators);
    }
    const form = new FormGroup(controls);
    this.connectComputedFields(form, fields);
    return form;
  }

  isInvalid(form: FormGroup, key: string): boolean {
    const control = form.get(key);
    return !!control && control.invalid && (control.dirty || control.touched);
  }

  private normalizeControlValue(field: FieldMetadata, value: unknown): unknown {
    if (value instanceof Date) {
      if (field.type === 'datetime') return this.formatLocalDateTime(value);
      if (field.type === 'date') return this.formatLocalDate(value);
    }
    if (typeof value !== 'string' || !value) return value;

    if (field.type === 'datetime') {
      const trimmed = value.trim();
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed) && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
        const parsed = new Date(trimmed);
        if (!Number.isNaN(parsed.getTime())) return this.formatLocalDateTime(parsed);
      }
      return trimmed
        .replace(/(\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/i, '')
        .slice(0, 16);
    }

    if (field.type === 'date') {
      const match = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
      return match?.[1] ?? value;
    }
    if (field.type === 'time') {
      const match = /^(\d{2}:\d{2})/.exec(value.trim());
      return match?.[1] ?? value;
    }
    return value;
  }

  private formatLocalDate(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  private formatLocalDateTime(date: Date): string {
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    return `${this.formatLocalDate(date)}T${hours}:${minutes}`;
  }

  private connectComputedFields(form: FormGroup, fields: FieldMetadata[]): void {
    for (const field of fields) {
      if (field.inForm === false || field.hidden) continue;

      const sourceKeys = field.computedFrom ?? this.inferFullNameSources(field.key);
      if (!sourceKeys.length) continue;

      const resolvedSources = sourceKeys
        .map((key) => this.resolveNameControl(form, key))
        .filter((control): control is FormControl => !!control);
      if (!resolvedSources.length) continue;

      const computedControl = form.get(field.key);
      if (!(computedControl instanceof FormControl)) continue;

      const update = () => {
        const computedValue = resolvedSources
          .map((control) => control.value)
          .filter((part): part is string => typeof part === 'string')
          .map((part) => part.trim())
          .filter(Boolean)
          .join(' ');
        computedControl.setValue(computedValue, { emitEvent: false });
      };

      update();
      for (const source of resolvedSources) source.valueChanges.subscribe(update);
    }
  }

  private inferFullNameSources(key: string): string[] {
    return /^full[._]?name$/i.test(key)
      ? ['firstName', 'middleName', 'lastName']
      : [];
  }

  private resolveNameControl(form: FormGroup, key: string): FormControl | undefined {
    const normalized = key.replace(/[_\s-]/g, '').toLowerCase();
    for (const controlName of Object.keys(form.controls)) {
      if (controlName.replace(/[_\s-]/g, '').toLowerCase() === normalized) {
        const control = form.get(controlName);
        return control instanceof FormControl ? control : undefined;
      }
    }
    return undefined;
  }
}
