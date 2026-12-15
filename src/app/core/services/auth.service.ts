import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { SettingsService } from './settings.service';
import { Observable } from 'rxjs';

@Injectable({
  providedIn: 'root'
})
export class AuthService {
  private http = inject(HttpClient);
  private settings = inject(SettingsService);
  private get baseUrl(): string {
    return this.settings.serverBase();
  }

  loginbarcode(username: string): Observable<any> {
    const url = `${this.baseUrl}/master/login/user`;
    const body = { username: username };
    return this.http.post(url, body);
  }
  login(username: string, password: string): Observable<any> {
    const url = `${this.baseUrl}/master/login`;
    const body = { username: username, password: password };
    //console.log(body)
    return this.http.post(url, body);
  }

  setUser(user: any) {
    sessionStorage.setItem('user', JSON.stringify(user));

  }
  getUser() {
    const user = sessionStorage.getItem('user');
    if (!user) return null;
    try {
      return JSON.parse(user);
    } catch {
      return null; // corrupted entry = not signed in
    }
  }
  logoff() {
    sessionStorage.removeItem('user');
  }

}
