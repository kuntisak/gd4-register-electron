import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { APP_CONFIG } from '../../../environments/environment';
import { Observable } from 'rxjs';

@Injectable({
  providedIn: 'root'
})
export class AuthService {
  private http = inject(HttpClient);
  private readonly baseUrl = `http://${APP_CONFIG.api_url}:6426`;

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
    return user ? JSON.parse(user) : null;
  }
  logoff() {
    sessionStorage.clear()
  }
  getDevice(computerName: any) {
    const url = `${this.baseUrl}/order/device/all`;
    const body = {
      computerName: computerName
    };
    const res: any = this.http.post(url, body).toPromise()
    if (res.status == 200) {
      sessionStorage.setItem('device', JSON.stringify(res.data));
      return res.data
    }
  }
  getDeviceName() {
    return sessionStorage.getItem('device')
  }

}
