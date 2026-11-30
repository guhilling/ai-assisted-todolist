package store

import (
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

// cancelledWith is a cancelled transaction with one reason per item, by its code.
func cancelledWith(codes ...string) *types.TransactionCanceledException {
	reasons := make([]types.CancellationReason, 0, len(codes))
	for _, code := range codes {
		reasons = append(reasons, types.CancellationReason{Code: aws.String(code)})
	}
	return &types.TransactionCanceledException{CancellationReasons: reasons}
}

func TestATransactionLostARaceOnlyByConditionsAndOtherWrites(t *testing.T) {
	for _, c := range []struct {
		codes []string
		want  bool
	}{
		{[]string{"None", "ConditionalCheckFailed"}, true},
		{[]string{"TransactionConflict", "None"}, true},
		{nil, false},
		{[]string{"None", "ValidationError"}, false},
		{[]string{"ConditionalCheckFailed", "ThrottlingError"}, false},
	} {
		if got := lostRace(cancelledWith(c.codes...)); got != c.want {
			t.Errorf("%v: got %v; want %v", c.codes, got, c.want)
		}
	}
}
