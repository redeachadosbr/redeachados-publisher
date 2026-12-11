FROM node:20-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg curl xz-utils ca-certificates && rm -rf /var/lib/apt/lists/*
RUN curl -fL --retry 2 https://github.com/PostgREST/postgrest/releases/download/v14.18/postgrest-v14.18-linux-static-x86-64.tar.xz -o /tmp/postgrest.tar.xz && echo '98de1c0be7787aea5f5e11a25f303ea0077634d6fc1000b687bfa825fd27d299  /tmp/postgrest.tar.xz' | sha256sum -c - && tar -xJf /tmp/postgrest.tar.xz -C /usr/local/bin && chmod 0755 /usr/local/bin/postgrest && rm /tmp/postgrest.tar.xz && postgrest --version
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY . .
RUN node --check shopeeFeaturedSearch.js && node --test tests/shopeeFeaturedSearch.test.js && node --check shopeeCurveAB.js && node --check public/curvas-ab.js && node --test tests/shopeeCurveAB.test.js
RUN node --check shopeeCurveAdsFit.js && node --test tests/shopeeCurveAdsFit.test.js
RUN node --check shopeeChromeCurves.js && node --check shopeeChromeExtensionZip.js && node --check chrome-extension-shopee/manager.js && node --check chrome-extension-shopee/background.js && node --check chrome-extension-shopee/visible-offers.js && node --test tests/shopeeChromeCurves.test.js tests/shopeeChromeExtensionZip.test.js
RUN node --check public/curvas-chrome.js && node --test tests/shopeeChromeUi.test.js tests/shopeeChromeBridgeHandshake.test.js tests/shopeeChromeMinimized.test.js && node --test tests/shopeeCurvasPremiumLayout.test.js
RUN node --test tests/shopeeChromeVisibleParser.test.js
# Financeiro: pedidos pagos, devoluções, rateio gerencial de Ads e regressões fiscais.
RUN node --check shopeeFinanceOrderCosts.js && node --check shopeeFinancePaid.js && node --check shopeeFinance.js && node --test tests/shopee-finance-order-costs.test.js tests/shopeeFinancePaid.test.js tests/shopee-finance-audit.test.js tests/shopee-finance-layout-period-1-13-0.test.js tests/shopee-finance-dashboard-1-11-0.test.js
RUN node --check shopeeProductViewTrends.js && node --check public/organic-top10.js && node --test tests/shopeeProductViewTrends.test.js
RUN node --check shopeeOrganicPerformance.js && node --check public/organic-top10.js && node --test tests/shopeeOrganicTop10.test.js tests/shopeeProductPerformanceMetrics.test.js
RUN node --check public/ads-historico-visual.js && node --check public/ads-improvements.js && node --check public/app.js && node --test tests/shopeeAdsImprovements.test.js tests/shopee-ads-date-1-19-9.test.js
RUN node --check public/optimizer-visual-reference.js && node --test tests/shopee-kit-visual-reference-retry.test.js tests/optimizerBridgeSourceAndThirdFallback.test.js
RUN node --check shopeePendingImageAudit.js && node --check shopeePendingImageStore.js && node --check shopeePendingImageEditor.js && node --check public/pending-images.js && node --test tests/shopeePendingImageAudit.test.js tests/shopeePendingImageStore.test.js tests/shopeePendingImageEditor.test.js
# Bloquear deploys com sintaxe inválida no editor de imagens e nas rotas Shopee.
RUN node --check shopeeSkuActiveResolver.js && node --test tests/shopeeActiveSkuResolver.test.js && node --check shopeeListingStatus.js && node --test tests/shopeeListingStatus.test.js && node --check shopeeDiscountDeferred.js && node --test tests/discountDeferredApproval.test.js && node --check shopeePricing.js && node --test tests/pricingFinalCents.test.js tests/shopee-margin-slider-live.test.js tests/shopee-margin-slider-live.test.js && node --check public/technical-memory.js && node --test tests/technicalMemory.test.js && node --check public/description-chatgpt-bridge.js && node --check public/description-modern-layout.js && node --test tests/descriptionChatgptBridge.test.js tests/shopee-description-chatgpt-import.test.js && node --check public/seo-chatgpt-bridge.js && node --check public/title-studio.js && node --check public/seo-modern-layout.js && node --check public/seo-title-scoring.js && node --test tests/seoTitleScore.test.js && node --test tests/seoChatgptBridge.test.js && node --check public/optimizer-image-studio.js && node --check public/app.js && node --check public/chatgptPrompts.js && node --check shopeeOptimizationWorkflow.js && node --check shopeeOptimizationWorkflowStore.js && node --check server.js && node --test tests/optimizerImageStudioActions.test.js && node --test tests/optimizerNineScenes.test.js && node --test tests/optimizerImageAutoResume.test.js && node --test tests/optimizerVerifiedSpecifications.test.js
RUN node --check shopeeOptimizationWorkflow.js && node --test tests/shopee-single-sku-seo-measurements.test.js
RUN node --test tests/shopee-title-pending-retry.test.js
RUN node --check public/technical-status.js && node --check public/optimizer-technical-studio.js && node --test tests/shopee-technical-status-consistency.test.js
RUN node --check public/optimizer-variations.js && node --test tests/shopeeVariationMedia.test.js
RUN node --test tests/shopee-execution-prepared-cta.test.js
RUN node --check public/optimizer-execution-visual.js && node --check public/optimizer-execution-dialog.js && node --test tests/optimizer-execution-visual.test.js tests/shopee-discount-prewrite-reconcile.test.js tests/shopee-price-one-cent-recovery.test.js
RUN node --test tests/shopee-execution-attribute-order.test.js tests/shopee-execution-rejected-start-recovery.test.js
RUN node --check public/imageSceneDiversity.js && node --check public/chatgptPrompts.js && node --check public/specificationCard.js && node --test tests/imageSceneDiversity.test.js tests/shopeeChatgptPrompts.test.js tests/imageCommercialCopyPremium.test.js
RUN node --check shopeeSupplierEvidenceFacts.js && node --test tests/shopee-technical-wedrop-complete-autofill.test.js
RUN node --test tests/shopee-kit-technical-source-autofill.test.js
RUN node --check catalog.js && node --test tests/catalogPriceRecovery.test.js
RUN node --check shopeeMarktPro.js && node --test tests/shopee-marktpro-video.test.js
RUN node --check shopeeVideoImportJobs.js && node --check shopeeVideoValidation.js && node --test tests/shopee-video-import-async.test.js tests/shopee-video-validation.test.js
RUN node --check shopeeOpenAiImages.js && node --test tests/shopeeOpenAiImages.test.js tests/shopee-image03-inline-ai.test.js tests/shopee-image03-manual-paste.test.js
RUN node --test tests/image03ComponentsAndSequence.test.js tests/optimizerWedropDimensionsNonblocking.test.js
RUN node --check wedropExcel.js && node --test tests/wedrop-excel-import.test.js
RUN node --check shopeeDescriptionComposer.js && node --test tests/shopee-description-commercial-order.test.js
RUN node --check public/fiscal-migration-run.js && node --check shopeeFiscalGap.js && node --test tests/shopee-fiscal-gap-official.test.js
RUN node --check shopeeStructuredFields.js && node --test tests/shopee-2392-cest-source-priority.test.js && node --test tests/shopee-fiscal-migration-cest00.test.js
RUN node --check shopeeMarketFloorApproval.js && node --test tests/shopee-2392-market-floor-discount.test.js
RUN node --check shopeeExecutionProgress.js && node --test tests/shopee-2392-prepared-not-stuck.test.js
RUN node --check shopeeExecutionHealth.js && node --test tests/shopeeExecutionRootHealth.test.js
RUN node --test tests/shopeeKitItemIdRegexRecovery.test.js
RUN node --test tests/shopeeKitImageBridgeProgress.test.js
RUN node --test tests/shopee-resume-manager-handshake.test.js
RUN node --test tests/optimizerBridgeFullRestartContract.test.js
RUN node --test tests/shopee-independent-sku-preparation.test.js
RUN node --test tests/shopee-fast-image-gallery.test.js
RUN node --test tests/shopee-seo-reattach-sku.test.js && node --test tests/seoAutomaticImport.test.js
RUN node --check public/chatgptUploadQueue.js && node --test tests/shopee-chatgpt-delivery.test.js && node --test tests/shopee-chatgpt-auto-import-repair.test.js
RUN node --check shopeeExecutionProgress.js && node --check public/app.js && node --test tests/shopee-real-progress-media-recovery.test.js && node --check shopeePricing.js && node --check shopeeDiscountPublish.js && node --test tests/shopee-303448-visible-coupon-ending.test.js && node --test tests/shopee-303448-live-readback-stage-progress.test.js && node --test tests/shopee-303448-readback-convergence.test.js && node --test tests/shopee-303448-condition-api-readback.test.js
RUN node --check public/kit-seo-helper.js && node --check public/kit-content-handoff.js && node --test tests/kitContentSeo.test.js tests/kitContentHandoff.test.js
RUN node --check public/kit-measurements.js && node --check public/kit-plus-image-brief.js && node --test tests/kitSkuMeasurements.test.js tests/kitImageMeasurementsFromFacts.test.js
RUN node --test tests/kitImageMasterPrompt.test.js && node --test tests/kitGalleryOrder.test.js && node --test tests/kitPlusImageBrief.test.js
RUN node --check public/kit-logistics-parser.js && node --check public/kit-logistics-ocr.js && node --test tests/kitLogisticsSmartImport.test.js tests/kitFormalPremiumLayout.test.js
RUN node --check public/kit-extension-runtime.js && node --check public/kit-extension-bridge.js && node --test tests/kitExtensionBridge.test.js
RUN node --check shopeeKitStoredSourcePolicy.js && node --test tests/kitStoredSourcePolicy.test.js
RUN node --check public/kit-research-handoff.js && node --test tests/kitResearchHandoff.test.js
RUN node --check shopeeKitAvailability.js && node --check shopeeKitBuilder.js && node --check shopeeKitImages.js && node --check public/kit-chat-result-parser.js && node --check public/kit-builder.js && node --test tests/kitChatResultParser.test.js tests/kitThemeValidation.test.js tests/shopeeKitAvailability.test.js tests/shopeeKitBuilder.test.js tests/shopeeKitReferenceLayout.test.js tests/shopee-kit-wizard-facts-persistence.test.js
RUN node --check shopeeKitLogisticsDraft.js && node --check public/kit-logistics-draft-ui.js && node --test tests/kitLogisticsPersistence.test.js
RUN node --check public/kit-builder.js && node --test tests/kitPublicationGuide.test.js
RUN node --test tests/kitManualSkuLines.test.js
RUN node --test tests/kitStockRecoveryGuide.test.js
RUN node --check public/kit-video-store.js && node --test tests/kitVideoPublish.test.js tests/kitWizardVideo.test.js
RUN node --check shopeeKitPublish.js && node --check shopeeKitPlatform.js && node --check shopeeKitPublicationService.js && node --check shopeeKitDiscountService.js && node --check shopeeKitDraftStore.js && node --check public/kit-builder.js && node --check server.js && node --test tests/shopeeKitPublish.test.js
RUN node --check shopeeKitDiscountDiscovery.js && node --check public/kit-existing-optimization.js && node --test tests/shopeeKitDiscountDiscovery.test.js
RUN node --check public/kit-existing-optimization.js && node --check public/app.js && node --check server.js && node --test tests/kitUnifiedExecutionContract.test.js
RUN node --test tests/shopee-kit-step10-resume.test.js
RUN node --check shopeeKitOptimization.js && node --test tests/shopee-kit-parent-model.test.js
RUN node --check shopeeKitDraftStore.js && node --check server.js && node --check public/kit-builder.js && node --check public/kit-existing-optimization.js && node --test tests/shopee-kit-target-relink.test.js
RUN node --test tests/shopee-kit-link-502-recovery.test.js
RUN node --test tests/shopee-kit-optimization-finalization.test.js
RUN node --check shopeeKitFiscalPreset.js && node --test tests/shopee-kit-fiscal-existing-draft.test.js
RUN node --check shopeeKitDraftStore.js && node --check public/kit-existing-optimization.js && node --test tests/shopee-kit-fiscal-origin-persist.test.js
RUN node --check public/kit-builder.js && node --check public/app.js && node --test tests/shopee-kit-step10-resilient.test.js
RUN node --check server.js && node --check shopeeExecutionPlan.js && node --test tests/shopee-kit-all-nine-stages.test.js && node --test tests/shopee-kit-auto-sweep-resume.test.js && node --test tests/shopee-kit-stage10-fiscal-discount-routing.test.js
RUN node --check shopeeExecutionHealth.js && node --check shopeeExecutionProgress.js && node --test tests/shopee-kit-discount-pending-status.test.js
RUN node --test tests/shopee-kit-trailing-space-link.test.js
RUN node --check shopeeExecutionKitDiscount.js && node --test tests/shopee-kit-discount-single-run.test.js
RUN node --check shopeeImageTransfer.js && node --check shopeeMediaApi.js && node --check shopeeExecutionPlan.js && node --check shopeeExecutionWorker.js && node --test tests/shopee-execution-media-fast-checkpoint.test.js tests/shopee-root-individual-execution.test.js tests/shopee-TRC0413-video-rejection-split.test.js
RUN node --check shopeeExecutionVideoRecovery.js && node --check shopeeExecutionStore.js && node --test tests/shopee-video-retry-completion.test.js tests/shopeeVideoListingReadback.test.js
ENV NODE_ENV=production
EXPOSE 10000
CMD ["npm","start"]


# Ponte: reinício isolado por SKU e imagem 03 pendente sem bloquear a sequência.
RUN node --check chrome-extension-chatgpt/background.js && node --check chrome-extension-chatgpt/runner.js && node --check chrome-extension-chatgpt/flow-policy.js && node --test tests/bridgeStartOverAndDeferred.test.js tests/optimizerStartOverToolbar.test.js

RUN node --check shopeeSessionStore.js && node --check shopeeManualVideo.js && node --check server.js && node --test tests/shopee-quota-protection.test.js

RUN node --check neonRuntime.js && node --test tests/neon-runtime.test.js

# Descontos em massa: impedir deploy se os novos testes falharem.
RUN node --check shopeeBulkDiscounts.js && node --check public/bulk-discounts.js && node --test tests/shopeeBulkDiscounts.test.js
