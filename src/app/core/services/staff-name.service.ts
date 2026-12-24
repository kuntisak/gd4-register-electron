import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { SettingsService } from './settings.service';

/** A guide sheet must not wait long for a name: after this the id is printed. */
const LOOKUP_MS = 2000;

/** Full name of a staff id (e.g. the confirmuserid of a prescription, which carries no name). Read only. */
@Injectable({ providedIn: 'root' })
export class StaffNameService {
  private http = inject(HttpClient);
  private settings = inject(SettingsService);
  /** Names found so far; a failed lookup is not kept, so the next sheet tries again. */
  private names = new Map<string, string>();

  /** '' when the name cannot be told. Never rejects. */
  async nameOf(userId: string | null | undefined): Promise<string> {
    const id = (userId ?? '').trim();
    // The server puts the id into a search pattern: only plain ids are looked up.
    if (!/^[a-z0-9_-]{1,20}$/i.test(id)) return '';
    const key = id.toLowerCase();
    const known = this.names.get(key);
    if (known) return known;
    try {
      const res: any = await firstValueFrom(
        this.http.post(`${this.settings.serverBase()}/master/login/user/v2`, { username: id }).pipe(timeout(LOOKUP_MS)),
      );
      const users: any[] = res?.status === 200 && Array.isArray(res.data) ? res.data : [];
      // The server also matches usernames: only the person with this very id counts.
      const name = String(users.find(u => String(u?.userID ?? '').toLowerCase() === key)?.fullname ?? '').trim();
      if (name) this.names.set(key, name);
      return name;
    } catch (e) {
      console.warn(`StaffNameService: no name for ${id}`, e);
      return '';
    }
  }
}
