import { getModuleById } from '@/config/modules';

export type Actor = { id: string; roles: string[]; permissions: string[] };
export function allowed(actor: Actor, ...codes: string[]) {
  return actor.roles.some(r => r === 'ADMIN' || r === 'SUPER_ADMIN') ||
    codes.some(code => actor.permissions.includes(code));
}

export function canOpen(actor: Actor, path: string, params: URLSearchParams) {
  const [, , name, sub] = path.split('/');
  if (path === '/driver' || path.startsWith('/driver/')) return allowed(actor, 'driver.view');
  if (!name || name === 'profile' || name === 'staff') return true;
  if (name === 'settings') return allowed(actor);
  if (name === 'finance' || name === 'hr') return !!getModuleById(name)?.requiredPermissions.some(p => actor.permissions.includes(p));
  if (name === 'overview') return allowed(actor, 'reports.view');
  const mod = getModuleById(name);
  if (!mod || !allowed(actor, ...mod.requiredPermissions)) return false;
  if (name === 'export' && sub === 'new') {
    return allowed(actor, params.get('mode') === 'hawb' ? 'house-awb.create' : 'export.create');
  }
  return true;
}

const areas: Record<string,string> = {
  'house-awbs':'house-awb', 'master-awbs':'master-awb', 'delivery-tasks':'delivery',
  deliveries:'delivery', 'delivery-notes':'delivery', assignments:'delivery', riders:'delivery',
  invoice:'billing', permissions:'roles', departments:'hr', positions:'hr',
  analytics:'reports', executive:'reports', operations:'reports', kpi:'reports',
  'activity-feed':'audit', accept:'export', scans:'tracking', barcode:'tracking',
  airlines:'settings', 'awb-types':'settings', stations:'settings', 'exchange-rates':'settings',
  currencies:'settings', 'freight-rates':'settings', sms:'settings', rules:'settings',
};
const modules = new Set(['billing','warehouse','delivery','customers','users','roles','hr','flights',
  'quotes','reports','settings','tcra','parcels','tracking','import','export','customs','manifests',
  'master-awb','house-awb','audit']);

export function canCall(actor: Actor, path: string, method: string, params: URLSearchParams) {
  const [, , resource, id, operation] = path.split('/');
  const read = method === 'GET' || method === 'HEAD';
  if (allowed(actor)) return true;
  if(resource==='recycle')return read||method==='POST';
  if (resource === 'staff-requests') return true;
  if (resource === 'settings') return false;
  if (resource === 'driver') return allowed(actor, 'driver.view') && (read || (method === 'PATCH' && allowed(actor, 'driver.update')));
  if (resource === 'users' && (id === 'complete-first-login' ||
      (id === actor.id && (read || method === 'PATCH') && !operation))) return true;
  if (resource === 'dashboard') return allowed(actor, (id || 'reports') + '.view');
  if (resource === 'payments' || (resource === 'billing' && method === 'POST' && id)) {
    return allowed(actor, 'billing.payment');
  }
  if (resource === 'warehouse' && id === 'accept') return allowed(actor, 'warehouse.receive');
  if (resource === 'warehouse' && method === 'POST') return allowed(actor, 'warehouse.create');
  if (resource === 'tcra' && !read) return allowed(actor, 'tcra.retry');
  if (resource === 'reports' && (!read || id === 'export')) return allowed(actor, 'reports.export');
  if (resource === 'users' && method === 'POST') return allowed(actor, 'users.invite', 'users.create');
  if (resource === 'permissions') return allowed(actor, 'roles.view');
  if (resource === 'riders' && !read) return allowed(actor, 'delivery.assign');
  if ((resource === 'assignments' && !read) || (resource === 'deliveries' && method === 'POST')) return allowed(actor, 'delivery.assign');
  if (read && ['airlines','awb-types','stations','currencies','exchange-rates','freight-rates'].includes(resource)) return true;
  if (!read && areas[resource] === 'settings') return false;
  if (read && ['master-awbs','house-awbs'].includes(resource)) {
    const scope = params.get('scope');
    if (scope && ['warehouse','export','import'].includes(scope)) return allowed(actor, scope + '.view');
  }
  if (resource === 'timeline' || resource === 'workflow-progress' || (resource === 'workflow' && read)) {
    const entity = resource === 'timeline' ? id : params.get('entityType');
    const grants: Record<string, string> = {
      MasterAWB: 'master-awb.view', HouseAWB: 'house-awb.view', BillingRecord: 'billing.view',
      DeliveryTask: 'delivery.view', Flight: 'flights.view',
    };
    return !!entity && !!grants[entity] && allowed(actor, grants[entity]);
  }
  // These endpoints use the signed-in user's identity or enforce per-record
  // workflow permissions in the handler.
  if (['user','me','notifications','ably','workflow','search','inbox',
       'quick-actions','upload'].includes(resource)) return true;
  if (['queues','documents','sla','escalations'].includes(resource))
    return allowed(actor, resource + (read ? '.view' : '.update'));
  if (resource === 'upload') return allowed(actor, 'documents.update','settings.update','customers.update');
  if (resource === 'batch') return false;
  const area = areas[resource] ?? resource;
  const verb = read ? 'view' : method === 'DELETE' ? 'delete' : method === 'POST' && !id ? 'create' : 'update';
  return modules.has(area) && allowed(actor, area + '.' + verb);
}
