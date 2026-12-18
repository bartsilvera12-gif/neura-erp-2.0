# Clonar el ERP 2.0 para un cliente nuevo

Cada cliente tiene **su propio repo y su propio schema** en el Supabase de producción
(`https://api.neura.com.py`), compartido con los demás sistemas de Neura. Todo
lo del 2.0 empieza con `erp_` (schemas) o `erp-` (buckets) para no chocar con nada. El código no
conoce a ningún cliente: lo único que cambia es `src/cliente.config.ts` y `.env.local`, y los dos
los escribe `npm run setup`.

Probado de punta a punta el 3-nov-2026 con un schema descartable (`erp_clon_prueba`): las recetas
arman la base desde cero, el resultado es idéntico a `erp_demo`, pasan todas las pruebas de plata y
stock (0 fallaron) y la revisión de seguridad da 0 problemas.

## La forma rápida: el formulario

Versión corta para el equipo, con cómo preparar la computadora y la llave SSH:
[PROGRAMADORES.md](PROGRAMADORES.md).

```bash
npm run clonar
```

Abre `http://localhost:4545` (solo en tu computadora). Completás el cliente, el administrador, el
rubro y los datos técnicos (el schema, el dominio y la carpeta se completan solos a partir del
nombre) y tocás **Clonar**. Hace los pasos 1 a 6 de abajo, en orden, mostrando el avance, y frena en
el primer error. El paso 4 (habilitar en Supabase) va al final, solo si pasaron las pruebas. Si algo
falla, corregís y volvés a tocar Clonar con los mismos datos: retoma la misma carpeta sin repetir lo
hecho.

Opcionales del formulario:
- **Instalar y compilar**: `npm ci` y `npm run build` en el clon.
- **Publicar el cliente** (tildada): el paso 7, solo.

Al final muestra el link del cliente funcionando y la contraseña inicial del admin (una sola vez).
Antes de usarlo necesitás lo del punto 0 (SSH y el `.env.local` de la flota en la raíz del 2.0).
Copia lo último commiteado del 2.0: si tenés cambios sin commit, no van.

Abajo está lo mismo a mano, paso por paso.

---

## 0. Antes de empezar

- Node 22 y git.
- Acceso por SSH al servidor de Supabase (`neura-erp` en `~/.ssh/config`). Los programadores usan
  la llave restringida del usuario `clonador`, que solo puede correr `psql` por la puerta
  `/usr/local/bin/erp-psql` (cómo se pide y se agrega: [PROGRAMADORES.md](PROGRAMADORES.md)). Todos los
  scripts pasan por esa puerta, así que no hace falta `psql` en tu máquina. El paso 4 necesita la llave
  del administrador.
- El `.env.local` de la flota (URL de Supabase, anon key y service role key). Pedíselo a quien
  administra el servidor. **Nunca se sube al repo.**
- Los datos del cliente:

| Dato | Ejemplo | Regla |
|---|---|---|
| Nombre | Ferretería República | como se muestra en la app |
| Schema | `erp_republica` | empieza con `erp_`, minúsculas, único, nunca `erp_demo` |
| Dominio | `republica.neura.com.py` | único por cliente |
| Admin | `admin@republica.com.py`, Juan Pérez | el primer usuario |
| Empresa | Ferretería República S.A. | razón social |
| Rubro | Comercio, Gastronomía, Sorteos, Inmobiliaria, Gimnasio o Comedor | define qué funciones arrancan prendidas |
| Color y logo | `#1F6F8B`, `logo.webp` | opcional; sin logo, el de Zentra |

Cada cliente tiene **todos los módulos**; lo que cambia es el rubro:
- **Comercio** (ferretería, almacén, tienda): caja, ventas, stock, compras, clientes y pedidos de
  mostrador. Nada de cocina.
- **Gastronomía** (restaurante, bar): lo de Comercio más Mesas y QR, Cocina y Recetas, ya dadas a los
  perfiles Cajero y Supervisor.
- **Sorteos** (rifas): sorteos con venta por web, WhatsApp y vendedores con link y PIN, revisión de
  comprobantes, cupones para la urna y sorteo del ganador. Sin cocina ni pedidos de mostrador.
- **Inmobiliaria**: venta y alquiler de casas, lotes y locales. Sin cocina ni pedidos de mostrador.
- **Gimnasio / academia**: clases con cupo, asistencias, membresías y recepción.
- **Comedor empresarial**: menú enfocado (Comedor, Inventario, Reportes). Caso especial; confirmalo con
  quien mantiene el 2.0 antes de usarlo para un cliente nuevo.

El administrador lo puede cambiar después en Configuración › Rubro y funciones, salvo que se le oculte
esa pantalla al clonar.

---

## 1. El repo del cliente

```bash
git clone https://github.com/bartsilvera12-gif/neura-erp-2.0.git neura-erp-republica
cd neura-erp-republica
git remote rename origin base          # el 2.0: de acá llegan los arreglos
git remote add origin https://github.com/<org>/neura-erp-republica.git
npm ci
```

Copiá el `.env.local` de la flota a la raíz del repo.

## 2. Personalizarlo

```bash
npm run setup -- --cliente "Ferretería República" --schema erp_republica \
  --dominio republica.neura.com.py --color "#1F6F8B" --logo ./logo.webp
```

Escribe `src/cliente.config.ts` (nombre, dominio, color, módulos, logo) y `.env.local` (schema,
`APP_URL` y `MENU_PUBLIC_URL` con https, y una `SIFEN_SECRETS_KEY` nueva solo de este cliente).
Rechaza `erp_demo`. Sin `--modulos` activa todos (es lo que usamos: el rubro va en el paso 5).

Omnicanal sale **simple** por defecto (`--omnicanal simple`): WhatsApp por QR atendido por personas, sin
bot vendedor ni respuestas rápidas, y el botón **Nuevo mensaje** aparece solo cuando hay un WhatsApp por
QR activo en Omnicanal › Canales. Para el rubro Sorteos el formulario pasa `--omnicanal completo` (con el bot).

## 3. Armar la base

```bash
npm run provision -- --schema erp_republica --ssh neura-erp
```

Corre las recetas de `db/canonical` **por número** (00, 10, … 100, 120) y anota cada una en la tabla
`_recetas` del schema. Volver a correrlo aplica **solo las que faltan**: si una falla, corregís y lo
corrés de nuevo; y para traer recetas nuevas del 2.0 alcanza con correrlo otra vez.

No se vuelven a correr recetas viejas sobre un schema con datos: alguna choca con reglas que agregó
una receta posterior (pasa con la 48 una vez cargada la empresa). Un schema armado antes de existir
`_recetas` se niega a seguir: pasale `--desde <primera receta que le falta>` una vez y las anteriores
quedan anotadas.

## 4. Habilitar en Supabase

Es la única parte que toca configuración compartida. La hace `erp-habilitar` en el servidor (lo
instala `scripts/servidor/instalar-clonador.sh`), después de los pasos 5 y 6:

```bash
ssh neura-erp '/usr/local/bin/erp-habilitar erp_republica republica.neura.com.py'
```

Revisa que el schema sea un clon armado (con `_recetas` y empresa), suma el schema a la API y lo anota
en `/var/log/erp-clientes.log` (`sudo erp-clientes lista`). Volver a correrlo no cambia nada. Con la
llave restringida solo acepta dominios `<nombre>.neura.com.py`; un dominio propio del cliente lo
habilita el administrador con el mismo comando.

**En producción (`/root/supabase/docker`) no se reinicia nada:**
- La lista de schemas de la API vive en la base (`pgrst.db_schemas` del rol `authenticator`, que manda
  sobre el `.env`). `erp-habilitar` la cambia ahí y avisa a la API (`notify pgrst, 'reload config'`):
  recarga en vivo en unos segundos. El `.env` se actualiza igual, para que quede al día.
- El login toma su lista de direcciones del `docker-compose.yml` (`GOTRUE_URI_ALLOW_LIST`, no del
  `.env`). Ya acepta `https://*.neura.com.py/**` y `http://localhost:3000/**` (3-nov-2026), así que un
  dominio `<nombre>.neura.com.py` no necesita nada. **Un dominio propio del cliente** sí: sumalo a
  `GOTRUE_URI_ALLOW_LIST` en el `docker-compose.yml` (con respaldo) y recreá solo `auth`
  (`docker compose up -d --no-deps auth`, unos segundos sin login para todos).
- El `.env` repite claves (`SITE_URL`, `ADDITIONAL_REDIRECT_URLS`): vale la última.

Sin el schema en la API la app da error al leer datos; sin el dominio en el login, los links de
invitación y de cambio de contraseña no vuelven al dominio del cliente.

## 5. Empresa y administrador

```bash
npm run seed-admin -- --schema erp_republica --ssh neura-erp \
  --empresa "Ferretería República S.A." --email admin@republica.com.py --nombre "Juan Pérez" \
  --rubro comercio            # o gastronomia, sorteos, inmobiliaria, gimnasio, comedor; --ocultar-rubro si para que el cliente no lo cambie
```

Crea la cuenta de acceso y, en el schema, la empresa y el usuario ADMIN. La primera sucursal, el
depósito, la caja, los perfiles y el catálogo de gastos los crea la base sola. Si no pasás
`--password`, genera una y la muestra una sola vez: pasásela al cliente por un canal seguro.
Si el email ya tiene cuenta en la flota, la usa sin cambiarle la contraseña. Correrlo dos veces no
duplica nada.

## 6. Verificar

```bash
npm run db:verify-rls -- --schema erp_republica --ssh neura-erp
PRUEBAS_SCHEMA=erp_republica npm run test:db
npm run build
npm run dev     # entrá con el admin en http://localhost:3000
```

- `db:verify-rls`: todas las tablas con RLS y nada abierto a usuarios sin sesión, salvo las funciones
  públicas a propósito (menú QR de las mesas, link del presupuesto, reserva del comedor, etc.). Tiene
  que decir **0 problema(s)**.
- `test:db`: tiene que terminar con **0 fallaron** (verás algo como "NNN pasaron, 0 fallaron"). Corre
  en una transacción que se deshace: no deja datos.

## 7. Publicar (GitHub, Cloudflare y Coolify)

El formulario lo hace solo con `erp-publicar` en el servidor, que tiene los tokens
(`/etc/erp-clonar/tokens.env`, solo root):

1. `erp-publicar repo <schema>`: crea el repo privado `neura-erp-<cliente>` en la cuenta de GitHub y
   devuelve una llave de escritura temporal; el formulario sube el código con ella.
2. `erp-publicar app <schema> <dominio>` (con el `.env.local` del clon por la entrada): borra la llave
   temporal, crea el registro A con proxy en Cloudflare, crea la app en Coolify (Dockerfile, build
   server, puerto 3000, healthcheck `/`, despliegue automático con cada push), carga las variables,
   publica y espera a que `https://<dominio>/login` responda.

Volver a correrlo no duplica nada. Solo publica clones ya habilitados y dominios `*.neura.com.py`.
Con un dominio propio del cliente, a mano:

- App nueva desde el repo del cliente, build pack **Dockerfile**, healthcheck `/`.
- Variables: todas las de `.env.local`. Las `NEXT_PUBLIC_*` también como variables de build.
- Dominio del cliente en la app y en Cloudflare (proxy https) apuntando al servidor de Coolify.
- Después de publicar: entrá con el admin en `https://<dominio>`.

---

## Trabajar en el clon sin perder los arreglos del 2.0

- **Recetas:** nunca edites una receta que ya se aplicó en algún cliente. Un cambio de base es una
  receta nueva con el número siguiente, idempotente (`create or replace`, `if not exists`), y se
  aplica con `npm run provision -- --schema <schema> --ssh neura-erp` (corre solo las nuevas).
- **Funciones nuevas:** `revoke execute … from public, anon` y `grant` a `authenticated` si la app
  la llama. Sin eso, `db:verify-rls` falla.
- **Algo que sirve para todos los clientes:** hacelo en el 2.0, no en el clon.
- **Traer arreglos del 2.0 al clon:**
  ```bash
  git fetch base && git merge base/main
  npm run provision -- --schema erp_republica --ssh neura-erp
  ```
  `src/cliente.config.ts` va a tener conflicto si el 2.0 lo cambió: quedate con el del cliente.

## Borrar un clon (por ejemplo, uno de prueba)

Además del schema, hay que sacar las tres cosas que quedan afuera. Con `psql -U supabase_admin` (por
SSH: `ssh neura-erp /usr/local/bin/erp-psql supabase_admin q`, con el SQL por la entrada):

```sql
select cron.unschedule(jobid) from cron.job where jobname = 'chat_sla_erp_republica';
drop policy if exists chat_topicos_erp_republica on realtime.messages;
drop schema if exists erp_republica cascade;
```

Y quitarlo de Supabase (con la llave del administrador):
`ssh neura-erp 'erp-habilitar --quitar erp_republica republica.neura.com.py'`.

---

## Lista final

- [ ] `src/cliente.config.ts` tiene el nombre, dominio y logo del cliente.
- [ ] Configuración › Rubro y funciones muestra el rubro elegido (o está oculta, si se pidió).
- [ ] `.env.local` tiene `APP_DB_SCHEMA=<schema del cliente>` y su propia `SIFEN_SECRETS_KEY`.
- [ ] `provision` terminó en "Listo".
- [ ] El schema está en `PGRST_DB_SCHEMAS` y el dominio en `ADDITIONAL_REDIRECT_URLS`.
- [ ] `db:verify-rls`: 0 problema(s). `test:db`: 0 fallaron.
- [ ] El admin entra en `https://<dominio>` y ve su empresa.
- [ ] El repo no menciona otro cliente: `git grep -n "erp_demo" -- src` no devuelve nada.
