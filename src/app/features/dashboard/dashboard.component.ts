import { Component, OnInit, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { catchError, forkJoin, Observable, of } from 'rxjs';
import { CrudEngine } from '../../core/crud/crud-engine.service';
import { CrudPage } from '../../core/crud/crud.models';
import { EntityMetadataRegistry } from '../../core/metadata/entity-registry.service';
import { CrudQuery } from '../../core/metadata/metadata.models';
import { PermissionService } from '../../core/permissions/permission.service';
import { ApiError } from '../../core/models/api.models';
import { AuthService } from '../../core/auth/auth.service';
import { TenantContextService } from '../../core/tenant/tenant-context.service';
import { ApiClientService } from '../../core/services/api-client.service';
import { FeedbackStateComponent } from '../../shared/components/feedback-state.component';

interface StatCard {
  label: string;
  value: string;
  note: string;
  icon: string;
  tone: string;
}

type DashboardPage = CrudPage<Record<string, unknown>> | null;

@Component({
  selector: 'app-dashboard',
  imports: [RouterLink, FeedbackStateComponent],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.scss',
})
export class DashboardComponent implements OnInit {
  readonly loading = signal(false);
  readonly hasLoaded = signal(false);
  readonly error = signal('');
  readonly recentStudentsError = signal('');
  readonly recentStudents = signal<Array<Record<string, unknown>>>([]);
  private readonly crud = inject(CrudEngine);
  private readonly registry = inject(EntityMetadataRegistry);
  private readonly permissions = inject(PermissionService);
  private readonly auth = inject(AuthService);
  private readonly context = inject(TenantContextService);
  private readonly api = inject(ApiClientService);
  private readonly failures = new Set<string>();
  private lastContextRevision = this.context.revision();

  constructor() {
    effect(() => {
      const revision = this.context.revision();
      if (revision !== this.lastContextRevision) {
        this.lastContextRevision = revision;
        this.refresh();
      }
    });
  }

  readonly cards = signal<StatCard[]>([
    { label: 'Total students', value: '—', note: 'Student records', icon: '◎', tone: '#3b82f6' },
    { label: 'Active staff', value: '—', note: 'Staff members', icon: '♧', tone: '#8b5cf6' },
    { label: 'Attendance today', value: '—', note: 'Attendance records', icon: '✓', tone: '#10b981' },
    { label: 'Fee payments today', value: '—', note: 'Payment records', icon: '$', tone: '#f59e0b' },
  ]);

  ngOnInit(): void {
    this.loading.set(true);
    this.registry.loadFromBackend(this.api).subscribe({
      next: () => this.refresh(),
      error: (error: ApiError) => {
        this.error.set(error.message ?? 'Dashboard metadata could not be loaded.');
        this.loading.set(false);
        this.hasLoaded.set(true);
      },
    });
  }

  todayLabel(): string {
    return new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date());
  }

  greeting(): string {
    const hour = new Date().getHours();
    return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  }

  firstName(): string {
    return this.auth.user()?.name.split(/\s+/)[0] ?? 'there';
  }

  refresh(): void {
    this.loading.set(true);
    this.error.set('');
    this.recentStudentsError.set('');
    this.failures.clear();
    const today = this.localDate();
    forkJoin({
      students: this.fetch('students', { page: 1, limit: 1 }),
      staff: this.fetch('staff', { page: 1, limit: 1, filters: { status: 'active' } }),
      attendance: this.fetch('attendance', { page: 1, limit: 1, filters: { date: today } }),
      fees: this.fetch('fee-collections', { page: 1, limit: 1, filters: { paymentDate: today } }),
      admissions: this.fetch('students', { page: 1, limit: 5, sortBy: 'createdAt', sortDirection: 'desc' }, 'student-admissions'),
    }).subscribe((result) => {
      this.cards.set([
        this.stat('Total students', result.students, 'students', 'Student records', '◎', '#3b82f6'),
        this.stat('Active staff', result.staff, 'staff', 'Active staff members', '♧', '#8b5cf6'),
        this.stat('Attendance today', result.attendance, 'attendance', 'Attendance records', '✓', '#10b981'),
        this.stat('Fee payments today', result.fees, 'fee-collections', 'Payment records', '$', '#f59e0b'),
      ]);
      this.recentStudents.set(result.admissions?.items ?? []);
      if (this.failures.size) this.error.set('Some dashboard information could not be loaded. Retry to try again.');
      this.hasLoaded.set(true);
      this.loading.set(false);
    });
  }

  canView(entity: string): boolean {
    const permission = this.registry.get(entity)?.permissions?.list;
    return !!permission && this.permissions.has(permission);
  }

  canCreate(entity: string): boolean {
    const permission = this.registry.get(entity)?.permissions?.create;
    return !!permission && this.permissions.has(permission);
  }

  hasQuickActions(): boolean {
    return (this.canView('students') && this.canCreate('students'))
      || ['attendance', 'fee-collections', 'reports'].some((key) => this.canView(key));
  }

  studentName(student: Record<string, unknown>): string {
    const name = [student['firstName'], student['middleName'], student['lastName']].filter(Boolean).join(' ');
    return String(student['name'] ?? (name || student['admissionNumber'] || 'Student'));
  }

  initials(name: string): string {
    return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || 'S';
  }

  formatDate(value: unknown): string {
    if (typeof value !== 'string' || !value) return '—';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(date);
  }

  private fetch(entityKey: string, query: CrudQuery, failureKey = entityKey): Observable<DashboardPage> {
    const entity = this.registry.get(entityKey);
    const permission = entity?.permissions?.list;
    if (!entity || !permission || !this.permissions.has(permission)) return of(null);
    return this.crud.list<Record<string, unknown>>(entity, query).pipe(
      catchError((error: ApiError) => {
        this.failures.add(failureKey);
        if (failureKey === 'student-admissions') this.recentStudentsError.set(error.message ?? 'Student records could not be loaded.');
        return of(null);
      }),
    );
  }

  private stat(
    label: string,
    result: DashboardPage,
    entityKey: string,
    note: string,
    icon: string,
    tone: string,
  ): StatCard {
    const entity = this.registry.get(entityKey);    
    const permitted = !!entity?.permissions?.list && this.permissions.has(entity.permissions.list);
    return {
      label,
      value: result ? result.pagination.total.toLocaleString() : permitted ? '—' : 'Restricted',
      note: result ? note : permitted ? 'Service data unavailable' : 'Not available for your role',
      icon,
      tone,
    };
  }

  private localDate(): string {
    const date = new Date();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
  }
}
