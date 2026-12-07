# RíoPesca — Guía de Compilación Web y Android (Cordova + SQLite)

## Requisitos previos para Android
1. **Node.js** >= 18 y `make` instalados.
2. **Java JDK 17** (`JAVA_HOME` configurado).
3. **Android SDK** (`ANDROID_HOME` y `platform-tools` / `build-tools` en `PATH`) y **Gradle**.

## Arquitectura de Base de Datos SQLite
- **En Android (Cordova):** Utiliza el plugin nativo `cordova-sqlite-storage` creando una base de datos interna (`riopesca.db`) almacenada localmente en el teléfono, sin requerir conexión a internet.
- **En Web (Navegador / Preview):** Utiliza `sql.js` (SQLite real en WebAssembly) persistido automáticamente en IndexedDB, con opción de exportar/restaurar respaldo `.db`.

## Comandos rápidos del Makefile

### 1. Desarrollo Web
```bash
make dev
```
Inicia la aplicación web en `http://localhost:3000`.

### 2. Compilar Web (Desarrollo y Producción)
```bash
make build-dev    # Compila en dist/ con configuración de desarrollo
make build-prod   # Compila optimizado para producción en dist/
```

### 3. Preparar proyecto Android con Cordova
```bash
make cordova-init
```
Crea la carpeta `www/`, agrega la plataforma `android` e instala `cordova-sqlite-storage`.

### 4. Compilar para Android (Dev, APK y AAB)
```bash
make android-dev  # Build web dev + APK debug
make android-run  # Build web dev + instala y abre en celular/emulador conectado por ADB
make apk-debug    # Build web producción + APK debug
make apk          # Build web producción + APK release
make aab          # Build web producción + Android App Bundle (.aab) para Google Play
```

### 5. Firmar APK o AAB para producción
```bash
make apk KEYSTORE=mi-llave.keystore KEY_ALIAS=riopesca STORE_PASS=tu_clave KEY_PASS=tu_clave
make aab KEYSTORE=mi-llave.keystore KEY_ALIAS=riopesca STORE_PASS=tu_clave KEY_PASS=tu_clave
```

Los archivos generados quedan en:
- **APK Debug:** `platforms/android/app/build/outputs/apk/debug/app-debug.apk`
- **APK Release:** `platforms/android/app/build/outputs/apk/release/`
- **AAB Release:** `platforms/android/app/build/outputs/bundle/release/app-release.aab`
