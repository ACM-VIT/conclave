import SwiftUI

struct LegalPageView: View {
    let title: String
    let page: LegalPage
    var onBack: (() -> Void)? = nil
    var onDone: (() -> Void)? = nil
    var androidBodyHeight: CGFloat? = nil
    @Environment(\.dismiss) private var dismiss

    #if SKIP
    private var resolvedAndroidBodyHeight: CGFloat {
        max(260.0, androidBodyHeight ?? 520.0)
    }
    #endif

    var body: some View {
        VStack(spacing: 0) {
            MeetingSheetHeader(
                title: title,
                onBack: onBack,
                onDone: { (onDone ?? { dismiss() })() }
            )

            ScrollView {
                VStack(alignment: .leading, spacing: ACMSpacing.md) {
                    ForEach(page.blocks) { block in
                        LegalSheetBlockView(block: block)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, ACMSpacing.lg)
                .padding(.top, ACMSpacing.lg)
                .padding(.bottom, ACMSpacing.xxl)
            }
            .acmColorBackground(ACMColors.bg)
            .frame(maxWidth: .infinity)
            #if SKIP
            .frame(height: resolvedAndroidBodyHeight)
            #else
            .frame(maxHeight: .infinity)
            #endif
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .acmColorBackground(ACMColors.bg)
    }
}

private struct LegalSheetBlockView: View {
    let block: LegalBlock

    var body: some View {
        if block.kind == LegalBlockKind.heading {
            Text(block.text)
                .font(ACMFont.trial(18, weight: .bold))
                .foregroundStyle(ACMColors.text)
                .padding(.top, ACMSpacing.xs)
                .accessibilityAddTraits(.isHeader)
        } else {
            VStack(alignment: .leading, spacing: ACMSpacing.xs) {
                HStack(alignment: .top, spacing: ACMSpacing.sm) {
                    if !block.marker.isEmpty { line(block.marker) }
                    line(block.text)
                }
                ForEach(0..<block.cells.count, id: \.self) { index in
                    line(cellText(block.cells[index]))
                }
            }
        }
    }

    private func line(_ text: String) -> some View {
        Text(text)
            .font(ACMFont.trial(15))
            .lineSpacing(4)
            .foregroundStyle(ACMColors.textMuted)
    }

    private func cellText(_ cell: LegalCell) -> String {
        var result = cell.label + ": "
        for span in cell.spans { result += span.text }
        return result
    }
}
