{{/* 모든 resource가 배포될 Namespace = helm install -n 으로 넘긴 값 */}}
{{- define "kubot.namespace" -}}
{{- .Release.Namespace -}}
{{- end }}

{{/* 모든 resource에 붙일 공통 label */}}
{{- define "kubot.labels" -}}
app.kubernetes.io/part-of: {{ .Chart.Name }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}