import { AvenxGuard } from 'avenx-core/runtime';

export default class AuthGuard extends AvenxGuard {
  canActivate() {
    return Boolean(localStorage.getItem('authToken'));
  }
}
