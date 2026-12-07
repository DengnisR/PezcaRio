.PHONY: help install dev build-dev build-prod sync-dev sync-prod cordova-init android-dev android-run apk-debug apk aab clean

CORDOVA := npx --yes cordova
VITE := npx vite

# Variables opcionales para firma de release (APK / AAB)
# Uso: make apk KEYSTORE=mi-llave.keystore KEY_ALIAS=riopesca STORE_PASS=123456 KEY_PASS=123456
KEYSTORE ?=
KEY_ALIAS ?=
STORE_PASS ?=
KEY_PASS ?=

SIGN_FLAGS := $(if $(KEYSTORE),--keystore="$(KEYSTORE)" --alias="$(KEY_ALIAS)" --storePassword="$(STORE_PASS)" --password="$(KEY_PASS)",)

help:
	@echo "Comandos disponibles para RíoPesca (Web + Cordova Android):"
	@echo ""
	@echo "  Desarrollo y Web:"
	@echo "    make install       Instala dependencias npm del proyecto"
	@echo "    make dev           Inicia servidor de desarrollo web (puerto 3000)"
	@echo "    make build-dev     Compila el bundle web en modo desarrollo (dist/)"
	@echo "    make build-prod    Compila el bundle web en modo producción (dist/)"
	@echo ""
	@echo "  Cordova y Android:"
	@echo "    make cordova-init  Agrega plataforma Android y plugin SQLite (cordova-sqlite-storage)"
	@echo "    make sync-dev      Compila web (dev) y prepara www/ para Cordova"
	@echo "    make sync-prod     Compila web (prod) y prepara www/ para Cordova"
	@echo "    make android-dev   Compila en modo dev y genera APK debug"
	@echo "    make android-run   Compila en modo dev y ejecuta en dispositivo/emulador conectado"
	@echo "    make apk-debug     Compila en producción y genera APK debug"
	@echo "    make apk           Compila en producción y genera APK release"
	@echo "    make aab           Compila en producción y genera Android App Bundle (.aab)"
	@echo ""
	@echo "  Limpieza:"
	@echo "    make clean         Elimina dist/, www/, platforms/ y plugins/"

install:
	npm install

dev:
	npm run dev

build-dev:
	$(VITE) build --mode development

build-prod:
	npm run build

sync-dev:
	CORDOVA_BUILD=true $(VITE) build --mode development
	node scripts/sync-cordova.mjs
	@if [ -d "platforms/android" ]; then $(CORDOVA) prepare android; fi

sync-prod:
	CORDOVA_BUILD=true npm run build
	node scripts/sync-cordova.mjs
	@if [ -d "platforms/android" ]; then $(CORDOVA) prepare android; fi

cordova-init: sync-prod
	@if [ ! -d "platforms/android" ]; then $(CORDOVA) platform add android; fi
	$(CORDOVA) plugin add cordova-sqlite-storage || true
	$(CORDOVA) prepare android

android-dev: sync-dev
	@if [ ! -d "platforms/android" ]; then $(MAKE) cordova-init; fi
	$(CORDOVA) build android --debug

android-run: sync-dev
	@if [ ! -d "platforms/android" ]; then $(MAKE) cordova-init; fi
	$(CORDOVA) run android

apk-debug: sync-prod
	@if [ ! -d "platforms/android" ]; then $(MAKE) cordova-init; fi
	$(CORDOVA) build android --debug

apk: sync-prod
	@if [ ! -d "platforms/android" ]; then $(MAKE) cordova-init; fi
	$(CORDOVA) build android --release -- --packageType=apk $(SIGN_FLAGS)

aab: sync-prod
	@if [ ! -d "platforms/android" ]; then $(MAKE) cordova-init; fi
	$(CORDOVA) build android --release -- --packageType=bundle $(SIGN_FLAGS)

clean:
	rm -rf dist www platforms plugins
