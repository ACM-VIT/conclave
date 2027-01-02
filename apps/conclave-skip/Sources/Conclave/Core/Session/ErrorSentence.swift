import Foundation

extension Error {
    var sentence: String {
        #if SKIP
        return ErrorSentence.of(self)
        #else
        return localizedDescription
        #endif
    }
}
