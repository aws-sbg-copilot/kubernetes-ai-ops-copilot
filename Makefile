# kubot 배포 자동화 (Minikube 로컬 / 동아리 EKS). 사용법: make help
# 규칙: 레시피 들여쓰기는 탭만 사용. 변수 줄 끝에 주석 금지 (주석 앞 공백이 값에 섞임)

# ---------- 변수 (make deploy ENV=eks TAG=abc1234 처럼 덮어쓰기 가능) ----------
TEAM ?= 1
NS := container-$(TEAM)
ENV ?= local
TAG ?= $(shell git rev-parse --short HEAD)
REGISTRY ?= ghcr.io/g4hyun
RELEASE := app
# EKS 공유 ALB 주소. 비워두면 Ingress status에서 자동 조회
ALB ?=
# rollback 대상 revision. 비워두면 직전 revision
REV ?=
# 시연 복구 예: HELM_ARGS="--set demo.game.resources.limits.memory=384Mi --set demo.game.playerMemoryMiB=0"
HELM_ARGS ?=

CHART := helm/kubernetes-ai-ops-copilot
PREFIX := /$(NS)

# 로컬 이미지 이름 (helm/values-local.yaml 의 repository 와 같아야 함)
LOCAL_MCP := copilot-mcp
LOCAL_AGENT := copilot-agent
LOCAL_FRONTEND := copilot-frontend
LOCAL_DEMO := copilot-demo

# GHCR 이미지 이름 (helm/values-eks.yaml 의 repository 와 같아야 함)
GHCR_MCP := $(REGISTRY)/kubot-kubernetes-mcp
GHCR_AGENT := $(REGISTRY)/kubot-agent-api
GHCR_FRONTEND := $(REGISTRY)/kubot-frontend
GHCR_DEMO := $(REGISTRY)/kubot-demo-app

ifeq ($(filter $(ENV),local eks),)
$(error ENV는 local 또는 eks만 가능 (현재: $(ENV)))
endif

ifeq ($(ENV),eks)
VALUES := helm/values-eks.yaml
else
VALUES := helm/values-local.yaml
endif

TAG_SET := --set mcp.image.tag=$(TAG) --set agent.image.tag=$(TAG) --set frontend.image.tag=$(TAG) --set demo.image.tag=$(TAG)

.PHONY: help setup context build load lint deploy test clean secret push rollback

help:
	@echo "로컬:  make setup → make build load deploy test"
	@echo "       make lint | make clean | make rollback [REV=n] | make secret"
	@echo "EKS:   make push → make deploy ENV=eks → make test ENV=eks | make rollback ENV=eks"
	@echo "현재값: ENV=$(ENV) NS=$(NS) TAG=$(TAG)"

# ---------- Minikube 1회 준비 (여러 번 실행해도 안전) ----------
setup:
	minikube status >/dev/null 2>&1 || minikube start
	minikube addons enable ingress
	kubectl create namespace $(NS) --dry-run=client -o yaml | kubectl apply -f -
	kubectl label namespace $(NS) pod-security.kubernetes.io/enforce=baseline --overwrite

# 배포·롤백·clean 전에 대상 클러스터와 NS를 출력. local인데 minikube가 아니면 중단
context:
	@echo "== context: $$(kubectl config current-context) | NS: $(NS) | ENV: $(ENV) | TAG: $(TAG)"
	@if [ "$(ENV)" = "local" ] && [ "$$(kubectl config current-context)" != "minikube" ]; then \
	    echo "ENV=local인데 context가 minikube가 아님 → kubectl config use-context minikube"; exit 1; \
	fi

# ---------- 3주차 (워크북 필수) ----------
build:
	docker build -t $(LOCAL_MCP):$(TAG) kubernetes-mcp
	docker build -t $(LOCAL_AGENT):$(TAG) agent-api
	docker build --build-arg BASE_PATH=$(PREFIX)/ -t $(LOCAL_FRONTEND):$(TAG) frontend
	docker build -t $(LOCAL_DEMO):$(TAG) demo-app

load:
	minikube image load $(LOCAL_MCP):$(TAG)
	minikube image load $(LOCAL_AGENT):$(TAG)
	minikube image load $(LOCAL_FRONTEND):$(TAG)
	minikube image load $(LOCAL_DEMO):$(TAG)

lint:
	helm lint $(CHART) -n $(NS) -f helm/values-local.yaml
	helm lint $(CHART) -n $(NS) -f helm/values-eks.yaml

deploy: context
	@if [ "$(ENV)" = "local" ]; then \
	    kubectl apply -n $(NS) -f helm/quota-local.yaml; \
	else \
	    echo "EKS: ResourceQuota/LimitRange는 운영진 관리 → 건너뜀"; \
	fi
	helm upgrade --install $(RELEASE) $(CHART) -n $(NS) -f $(VALUES) $(TAG_SET) $(HELM_ARGS)

# health 확인까지만. 전체 E2E(AI 진단 흐름)는 별도 수동 검증
# 18080/18081은 사람이 쓰는 port-forward용이라 test는 18090을 따로 사용
test:
	kubectl -n $(NS) wait --for=condition=Available deployment --all --timeout=180s
	kubectl -n $(NS) get pods
	@if [ "$(ENV)" = "local" ]; then \
	    kubectl -n $(NS) port-forward svc/frontend 18090:80 >/dev/null 2>&1 & PF=$$!; \
	    sleep 3; \
	    URL=http://127.0.0.1:18090$(PREFIX)/health; \
	    CODE=$$(curl -s -o /dev/null -w '%{http_code}' $$URL); \
	    kill $$PF 2>/dev/null; \
	else \
	    HOST="$(ALB)"; \
	    [ -n "$$HOST" ] || HOST=$$(kubectl -n $(NS) get ingress frontend -o jsonpath='{.status.loadBalancer.ingress[0].hostname}'); \
	    URL=http://$$HOST$(PREFIX)/health; \
	    CODE=$$(curl -s -o /dev/null -w '%{http_code}' $$URL); \
	fi; \
	echo "$$URL → $$CODE"; \
	[ "$$CODE" = "200" ]

# 차트 릴리스만 삭제. Namespace·quota는 지우지 않음
clean: context
	@if helm status $(RELEASE) -n $(NS) >/dev/null 2>&1; then \
	    helm uninstall $(RELEASE) -n $(NS); \
	else \
	    echo "릴리스 $(RELEASE) 없음"; \
	fi
	@echo "Namespace $(NS)는 삭제하지 않음"

# OpenAI 키 Secret 생성/갱신 (export OPENAI_API_KEY=... 후 실행). 키는 레포에 저장하지 않음
secret: context
	@[ -n "$$OPENAI_API_KEY" ] || { echo "먼저 export OPENAI_API_KEY=..."; exit 1; }
	@kubectl -n $(NS) create secret generic copilot-llm --from-literal=OPENAI_API_KEY="$$OPENAI_API_KEY" --dry-run=client -o yaml | kubectl apply -f -
	kubectl -n $(NS) rollout restart deployment agent-api

# ---------- 4주차 (EKS) ----------
# EKS 노드가 amd64라 --platform 고정. 같은 TAG 덮어쓰기 방지를 위해 커밋 안 된 변경이 있으면 중단
push:
	@git diff --quiet HEAD || { echo "커밋 안 된 변경 있음 → 커밋 후 push"; exit 1; }
	docker build --platform linux/amd64 -t $(GHCR_MCP):$(TAG) kubernetes-mcp
	docker build --platform linux/amd64 -t $(GHCR_AGENT):$(TAG) agent-api
	docker build --platform linux/amd64 --build-arg BASE_PATH=$(PREFIX)/ -t $(GHCR_FRONTEND):$(TAG) frontend
	docker build --platform linux/amd64 -t $(GHCR_DEMO):$(TAG) demo-app
	docker push $(GHCR_MCP):$(TAG)
	docker push $(GHCR_AGENT):$(TAG)
	docker push $(GHCR_FRONTEND):$(TAG)
	docker push $(GHCR_DEMO):$(TAG)

rollback: context
	helm history $(RELEASE) -n $(NS) --max 5
	helm rollback $(RELEASE) $(REV) -n $(NS)
	helm history $(RELEASE) -n $(NS) --max 5
